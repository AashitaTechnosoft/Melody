import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/core.dart';
import '../../state/app_store.dart';
import '../theme.dart';
import '../widgets/common.dart';
import 'generating_screen.dart';

class _Row {
  _Row(this.key, String text) : ctl = TextEditingController(text: text);
  final int key;
  final TextEditingController ctl;
  final FocusNode focus = FocusNode();

  void dispose() {
    ctl.dispose();
    focus.dispose();
  }
}

/// Edit the AI draft: sections, line text, part tags, regenerate, key suggestion.
class LyricsEditorScreen extends StatefulWidget {
  const LyricsEditorScreen({super.key, required this.songId});
  final String songId;

  @override
  State<LyricsEditorScreen> createState() => _LyricsEditorScreenState();
}

class _LyricsEditorScreenState extends State<LyricsEditorScreen> {
  AppStore? _store;
  Song? _song;
  final List<_Row> _rows = [];
  final _title = TextEditingController();
  Timer? _debounce;
  int _nextKey = 0;
  int? _regenStart;
  bool _init = false;

  // Server sync: edits are re-timed locally at once and PUT to the API
  // after a short pause.
  Timer? _saveTimer;
  Future<void>? _inFlight;
  int _edits = 0;
  int _savedEdits = 0;
  ApiException? _saveError;
  bool _creating = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _store = AppScope.read(context);
    if (_init) return;
    _init = true;
    final s = _store!.songById(widget.songId);
    if (s != null) {
      _adopt(s);
    } else {
      _load();
    }
  }

  bool _loading = false;
  ApiException? _loadError;

  /// Opens a song that isn't in the local list yet.
  Future<void> _load() async {
    setState(() {
      _loading = true;
      _loadError = null;
    });
    try {
      final s = await _store!.refreshSong(widget.songId);
      if (!mounted) return;
      setState(() => _adopt(s));
    } on ApiException catch (e) {
      if (mounted) setState(() => _loadError = e);
    }
    if (mounted) setState(() => _loading = false);
  }

  /// Replaces the editor content with [s] (initial load or AI rewrite).
  void _adopt(Song s) {
    _song = s;
    _title.text = s.title;
    final old = [..._rows];
    _rows
      ..clear()
      ..addAll([for (final l in s.lines) _Row(_nextKey++, l.text)]);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      for (final r in old) {
        r.dispose();
      }
    });
  }

  @override
  void dispose() {
    if (_debounce?.isActive ?? false) {
      _debounce!.cancel();
      // Flush the pending edit after the tree is unlocked.
      final store = _store;
      final pending = relayoutSong(_song!);
      Future.microtask(() => store?.upsertSong(pending));
    }
    _saveTimer?.cancel();
    if (_edits != _savedEdits && _song != null && !_creating) {
      // Leaving with unsaved edits: save in the background.
      final store = _store;
      final pending = _song!;
      Future.microtask(() => store?.saveSong(_savable(pending)).then((_) {}, onError: (_) {}));
    }
    _title.dispose();
    for (final r in _rows) {
      r.dispose();
    }
    super.dispose();
  }

  // ---------- editing ----------

  bool get _saving => (_debounce?.isActive ?? false) || (_saveTimer?.isActive ?? false) || _inFlight != null;

  void _schedule() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 400), _commit);
    setState(() {});
  }

  /// Re-times the melody for the edited lyrics and saves the song.
  void _commit() {
    _debounce?.cancel();
    final s = _song;
    if (s == null || !mounted) return;
    final next = relayoutSong(s);
    _song = next;
    _store!.upsertSong(next);
    _edits++;
    _saveTimer?.cancel();
    _saveTimer = Timer(const Duration(milliseconds: 700), () => _save());
    setState(() {});
  }

  /// The API rejects blank lines, so they stay local until filled in.
  static Song _savable(Song s) => s.copyWith(
    lines: [
      for (final l in s.lines)
        if (l.text.trim().isNotEmpty) l,
    ],
  );

  /// `PUT /api/songs/:id`. Waits for a save already in flight, then saves the
  /// latest edits. Returns false if the save failed.
  Future<bool> _save() async {
    _saveTimer?.cancel();
    while (_inFlight != null) {
      await _inFlight;
    }
    final s = _song;
    if (s == null || !mounted) return false;
    if (_edits == _savedEdits) return _saveError == null;
    final edits = _edits;
    final body = _savable(s);
    if (body.lines.isEmpty) return false;
    var ok = true;
    final f = () async {
      try {
        final saved = await _store!.saveSong(body);
        _savedEdits = edits;
        _saveError = null;
        // Take the server's ids and timing if nothing changed meanwhile.
        if (mounted && _edits == edits && saved.lines.length == _song!.lines.length) _song = saved;
      } on ApiException catch (e) {
        ok = false;
        _saveError = e;
      }
    }();
    _inFlight = f;
    if (mounted) setState(() {});
    await f;
    _inFlight = null;
    if (mounted) setState(() {});
    return ok;
  }

  void _setLines(List<LyricLine> lines) => _song = _song!.copyWith(lines: lines);

  void _onText(int i, String v) {
    final lines = [..._song!.lines];
    lines[i] = lines[i].copyWith(text: v);
    _setLines(lines);
    _schedule();
  }

  void _onTitle(String v) {
    _song = _song!.copyWith(title: v.trim().isEmpty ? 'Untitled Song' : v.trim());
    _schedule();
  }

  void _cyclePart(int i) {
    final lines = [..._song!.lines];
    lines[i] = lines[i].copyWith(part: nextPart(lines[i].part));
    _setLines(lines);
    _commit();
  }

  void _addLine(int afterEnd) {
    final lines = [..._song!.lines];
    final ref = lines[afterEnd - 1];
    lines.insert(
      afterEnd,
      LyricLine(id: 'new', section: ref.section, text: '', part: ref.part, startMs: 0, endMs: 0, notes: const []),
    );
    final row = _Row(_nextKey++, '');
    _rows.insert(afterEnd, row);
    _setLines(lines);
    _commit();
    HapticFeedback.lightImpact();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) row.focus.requestFocus();
    });
  }

  void _deleteLine(int i) {
    if (_song!.lines.length <= 1) return;
    final lines = [..._song!.lines]..removeAt(i);
    final row = _rows.removeAt(i);
    _setLines(lines);
    _commit();
    HapticFeedback.mediumImpact();
    // The TextField still holds the controller until this frame is built.
    WidgetsBinding.instance.addPostFrameCallback((_) => row.dispose());
  }

  /// `POST /api/songs/:id/regenerate-section`: the AI rewrites the section.
  Future<void> _regenerate(int start, int end) async {
    if (_regenStart != null) return;
    FocusScope.of(context).unfocus();
    setState(() => _regenStart = start);
    if (_debounce?.isActive ?? false) _commit();
    final kind = _song!.lines[start].section;
    try {
      // The rewrite works on the saved lyrics, so save first.
      if (!await _save()) {
        throw _saveError ?? const ApiException(code: 'save_failed', message: 'Could not save your edits.');
      }
      final song = await _store!.regenerateSection(widget.songId, kind);
      if (!mounted) return;
      setState(() {
        _adopt(song);
        _regenStart = null;
      });
      HapticFeedback.mediumImpact();
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => _regenStart = null);
      showError(context, e); // ai_refused is shown as the server wrote it
    }
  }

  /// Consecutive lines with the same section form a group: (start, endExclusive).
  List<(int, int)> _groups(List<LyricLine> lines) {
    final out = <(int, int)>[];
    var s = 0;
    for (var i = 1; i <= lines.length; i++) {
      if (i == lines.length || lines[i].section != lines[s].section) {
        out.add((s, i));
        s = i;
      }
    }
    return out;
  }

  Future<void> _createMusic(int transpose) async {
    final song = _song!;
    if (song.lines.any((l) => l.text.trim().isEmpty)) {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Fill in or delete the empty lines first.')));
      return;
    }
    FocusScope.of(context).unfocus();
    _debounce?.cancel();
    setState(() => _creating = true);
    // Save the final lyrics in the suggested key, then start generation.
    _song = relayoutSong(song).copyWith(key: transposeKey(song.key, transpose));
    _edits++;
    final ok = await _save();
    if (!mounted) return;
    if (!ok) {
      setState(() => _creating = false);
      showError(context, _saveError ?? const ApiException(code: 'save_failed', message: 'Could not save your lyrics.'));
      return;
    }
    replacePage(context, GeneratingScreen(songId: song.id));
  }

  // ---------- UI ----------

  @override
  Widget build(BuildContext context) {
    final store = AppScope.of(context);
    final song = _song;
    final c = context.colors;
    if (song == null) {
      return Scaffold(
        backgroundColor: c.bg,
        appBar: AppBar(backgroundColor: c.bg, surfaceTintColor: Colors.transparent),
        body: _loading
            ? const LoadingView(label: 'Opening your draft…')
            : _loadError != null && !_loadError!.isNotFound
            ? ErrorView(error: _loadError!, onRetry: _load)
            : const EmptyState(icon: Icons.music_off_rounded, title: 'Song not found'),
      );
    }
    final choice = song.isDuet ? suggestedChoice(store.profile) : SingChoice.solo;
    final profile = store.effectiveProfile;
    final t = suggestedTranspose(song, profile, choice);
    final groups = _groups(song.lines);
    final meta = context.text.bodySmall?.copyWith(color: c.textMuted);
    final mono = monoStyle(fontSize: 12, color: c.textMuted);

    return Scaffold(
      backgroundColor: c.bg,
      appBar: AppBar(
        backgroundColor: c.bg,
        surfaceTintColor: Colors.transparent,
        scrolledUnderElevation: 0,
        title: Text('Edit lyrics', style: context.text.titleMedium),
        actions: [
          Padding(
            padding: const EdgeInsets.only(right: AppSpacing.lg),
            child: Center(
              child: AnimatedSwitcher(
                duration: const Duration(milliseconds: 200),
                child: _saving || _saveError == null
                    ? Row(
                        key: ValueKey(_saving),
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          _saving
                              ? SizedBox(
                                  width: 12,
                                  height: 12,
                                  child: CircularProgressIndicator(strokeWidth: 1.5, color: c.textFaint),
                                )
                              : Icon(Icons.check_rounded, size: 14, color: c.textFaint),
                          const SizedBox(width: 6),
                          Text(
                            _saving ? 'Saving…' : 'Saved',
                            style: context.text.bodySmall?.copyWith(color: c.textFaint),
                          ),
                        ],
                      )
                    : TextButton.icon(
                        key: const ValueKey('save-error'),
                        onPressed: () {
                          showError(context, _saveError!);
                          _edits++;
                          _save();
                        },
                        style: TextButton.styleFrom(foregroundColor: c.danger, visualDensity: VisualDensity.compact),
                        icon: const Icon(Icons.warning_amber_rounded, size: 15),
                        label: const Text(
                          'Not saved · Retry',
                          style: TextStyle(fontSize: 12, fontWeight: FontWeight.w500),
                        ),
                      ),
              ),
            ),
          ),
        ],
      ),
      body: GestureDetector(
        onTap: () => FocusScope.of(context).unfocus(),
        behavior: HitTestBehavior.translucent,
        child: ListView(
          keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
          padding: const EdgeInsets.fromLTRB(AppSpacing.lg, AppSpacing.sm, AppSpacing.lg, AppSpacing.xxl),
          children: [
            Row(
              children: [
                SongCover(song: song, size: 72, radius: AppRadius.lg),
                const SizedBox(width: AppSpacing.lg),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('Lyrics editor', style: meta),
                      TextField(
                        controller: _title,
                        onChanged: _onTitle,
                        maxLength: 120,
                        buildCounter: (_, {required currentLength, required isFocused, maxLength}) => null,
                        textCapitalization: TextCapitalization.words,
                        style: context.text.headlineSmall,
                        decoration: const InputDecoration(
                          isDense: true,
                          filled: false,
                          contentPadding: EdgeInsets.symmetric(vertical: 4),
                          border: InputBorder.none,
                          enabledBorder: InputBorder.none,
                          focusedBorder: InputBorder.none,
                          hintText: 'Song title',
                        ),
                      ),
                      Text.rich(
                        TextSpan(
                          children: [
                            TextSpan(text: '${capitalize(song.mood.name)} · ${styleLabel(song)} · '),
                            TextSpan(text: '${song.bpm}', style: mono),
                            TextSpan(text: ' bpm · ${song.isDuet ? 'Duet' : 'Solo'}'),
                          ],
                        ),
                        style: meta,
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: AppSpacing.xl),
            if (song.isDuet)
              Wrap(
                spacing: 8,
                runSpacing: 8,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Text('Tap a tag to change who sings the line:', style: meta),
                  const PartTag(Part.male, compact: true),
                  const PartTag(Part.female, compact: true),
                  const PartTag(Part.both, compact: true),
                ],
              )
            else
              Text('Solo song. You sing every line.', style: meta),
            const SizedBox(height: 4),
            Text('Swipe a line left to delete it.', style: context.text.bodySmall?.copyWith(color: c.textFaint)),
            const SizedBox(height: AppSpacing.lg),
            for (final (start, end) in groups) _buildGroup(song, start, end),
            _KeyCard(song: song, profile: profile, transpose: t),
          ],
        ),
      ),
      bottomNavigationBar: DecoratedBox(
        decoration: BoxDecoration(
          color: c.bg,
          border: Border(top: BorderSide(color: c.separator, width: 0.5)),
        ),
        child: SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(AppSpacing.lg, AppSpacing.md, AppSpacing.lg, AppSpacing.md),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                PrimaryButton(
                  label: _creating ? 'Saving lyrics…' : 'Create music',
                  icon: Icons.graphic_eq_rounded,
                  busy: _creating,
                  onPressed: _regenStart == null && !_creating ? () => _createMusic(t) : null,
                ),
                const SizedBox(height: AppSpacing.sm),
                Text.rich(
                  TextSpan(
                    children: [
                      TextSpan(
                        text: '${song.lines.length}',
                        style: monoStyle(fontSize: 12, color: c.textFaint),
                      ),
                      const TextSpan(text: ' lines · '),
                      TextSpan(
                        text: '~${(song.durationMs / 1000).round()}s',
                        style: monoStyle(fontSize: 12, color: c.textFaint),
                      ),
                    ],
                  ),
                  style: context.text.bodySmall?.copyWith(color: c.textFaint),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildGroup(Song song, int start, int end) {
    final c = context.colors;
    final kind = song.lines[start].section;
    final busy = _regenStart == start;
    // The API rewrites the first block of a section kind only, so later
    // repeats (e.g. a second chorus) can't be regenerated on their own.
    final canRegenerate = song.lines.indexWhere((l) => l.section == kind) == start;
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.md),
      child: AppCard(
        padding: const EdgeInsets.fromLTRB(AppSpacing.lg, AppSpacing.md, AppSpacing.sm, AppSpacing.sm),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Text(
                  sectionLabel[kind]!,
                  style: context.text.bodyMedium?.copyWith(color: c.textMuted, fontWeight: FontWeight.w600),
                ),
                const Spacer(),
                if (canRegenerate)
                  TextButton.icon(
                    onPressed: _regenStart == null && !_creating ? () => _regenerate(start, end) : null,
                    style: TextButton.styleFrom(foregroundColor: c.text, visualDensity: VisualDensity.compact),
                    icon: busy
                        ? SizedBox(
                            width: 14,
                            height: 14,
                            child: CircularProgressIndicator(strokeWidth: 2, color: c.accent),
                          )
                        : const Icon(Icons.refresh_rounded, size: 17),
                    label: Text(busy ? 'Rewriting…' : 'Regenerate section'),
                  ),
              ],
            ),
            const SizedBox(height: 4),
            if (busy)
              ClipRRect(
                borderRadius: BorderRadius.circular(2),
                child: LinearProgressIndicator(minHeight: 2, color: c.accent, backgroundColor: c.border),
              ),
            AnimatedOpacity(
              duration: const Duration(milliseconds: 250),
              opacity: busy ? 0.4 : 1,
              child: Container(
                margin: const EdgeInsets.only(right: AppSpacing.sm),
                decoration: BoxDecoration(
                  border: Border(
                    top: BorderSide(color: c.separator, width: 0.5),
                    bottom: BorderSide(color: c.separator, width: 0.5),
                  ),
                ),
                child: Column(
                  children: [
                    for (var i = start; i < end; i++) ...[
                      if (i > start) Divider(height: 1, color: c.border),
                      _buildLine(song, i),
                    ],
                  ],
                ),
              ),
            ),
            const SizedBox(height: 4),
            TextButton.icon(
              onPressed: _regenStart == null ? () => _addLine(end) : null,
              style: TextButton.styleFrom(foregroundColor: c.textMuted, visualDensity: VisualDensity.compact),
              icon: const Icon(Icons.add_rounded, size: 17),
              label: const Text('Add line'),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildLine(Song song, int i) {
    final c = context.colors;
    final line = song.lines[i];
    final row = _rows[i];
    final canDelete = song.lines.length > 1 && _regenStart == null;
    return Dismissible(
      key: ValueKey(row.key),
      direction: canDelete ? DismissDirection.endToStart : DismissDirection.none,
      onDismissed: (_) => _deleteLine(_rows.indexOf(row)),
      background: Container(
        padding: const EdgeInsets.only(right: AppSpacing.lg),
        alignment: Alignment.centerRight,
        color: c.tint(c.danger, 0.12),
        child: Icon(Icons.delete_outline_rounded, color: c.danger),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 2),
        child: Row(
          children: [
            if (song.isDuet) PartTag(line.part, compact: true, onTap: _regenStart == null ? () => _cyclePart(i) : null),
            const SizedBox(width: 8),
            Expanded(
              child: TextField(
                controller: row.ctl,
                focusNode: row.focus,
                onChanged: (v) => _onText(_rows.indexOf(row), v),
                enabled: _regenStart == null,
                maxLines: null,
                textInputAction: TextInputAction.done,
                textCapitalization: TextCapitalization.sentences,
                style: context.text.bodyLarge?.copyWith(fontSize: 15.5),
                decoration: InputDecoration(
                  isDense: true,
                  filled: false,
                  hintText: 'Write a line…',
                  hintStyle: TextStyle(color: c.textFaint),
                  contentPadding: const EdgeInsets.symmetric(vertical: 10),
                  border: InputBorder.none,
                  enabledBorder: InputBorder.none,
                  focusedBorder: InputBorder.none,
                  disabledBorder: InputBorder.none,
                ),
              ),
            ),
            IconButton(
              tooltip: 'Delete line',
              visualDensity: VisualDensity.compact,
              onPressed: canDelete ? () => _deleteLine(_rows.indexOf(row)) : null,
              icon: Icon(Icons.delete_outline_rounded, size: 17, color: c.textFaint),
            ),
          ],
        ),
      ),
    );
  }
}

/// "Key for your voice": the voice range and the key the music will be
/// created in.
class _KeyCard extends StatelessWidget {
  const _KeyCard({required this.song, required this.profile, required this.transpose});

  final Song song;
  final VoiceProfile profile;
  final int transpose;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final label = voiceTypeRanges[profile.voiceType]!.label;
    final newKey = transposeKey(song.key, transpose);
    final st = transpose == 0 ? 'original key' : '${transpose > 0 ? '+' : ''}$transpose semitones';
    final muted = context.text.bodySmall?.copyWith(color: c.textMuted, height: 1.45);
    return AppCard(
      padding: const EdgeInsets.all(AppSpacing.lg + 4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(Icons.key_outlined, size: 16, color: c.textMuted),
              const SizedBox(width: 8),
              Text('Key for your voice', style: context.text.bodyMedium?.copyWith(fontWeight: FontWeight.w600)),
            ],
          ),
          const SizedBox(height: AppSpacing.sm),
          Text.rich(
            TextSpan(
              children: [
                TextSpan(text: '$label, comfortable '),
                TextSpan(
                  text: '${midiToName(profile.comfortLowMidi)}–${midiToName(profile.comfortHighMidi)}',
                  style: monoStyle(fontSize: 12.5, color: c.textMuted),
                ),
              ],
            ),
            style: muted,
          ),
          const SizedBox(height: AppSpacing.md),
          Container(
            padding: const EdgeInsets.symmetric(vertical: AppSpacing.md),
            decoration: BoxDecoration(
              border: Border(
                top: BorderSide(color: c.separator, width: 0.5),
                bottom: BorderSide(color: c.separator, width: 0.5),
              ),
            ),
            child: Row(
              children: [
                Expanded(child: Text('Music will be created in', style: context.text.bodyMedium)),
                Text(
                  newKey,
                  style: monoStyle(fontSize: 15, fontWeight: FontWeight.w600, color: c.text),
                ),
              ],
            ),
          ),
          const SizedBox(height: AppSpacing.sm),
          Text.rich(
            TextSpan(
              children: [
                const TextSpan(text: 'Original key '),
                TextSpan(
                  text: song.key,
                  style: monoStyle(fontSize: 12, color: c.textFaint),
                ),
                TextSpan(text: ' · $st.'),
              ],
            ),
            style: context.text.bodySmall?.copyWith(color: c.textFaint),
          ),
        ],
      ),
    );
  }
}
