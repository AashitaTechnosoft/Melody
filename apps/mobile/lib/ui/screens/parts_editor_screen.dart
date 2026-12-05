import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../audio/wav_player.dart';
import '../../core/core.dart';
import '../../state/app_store.dart';
import '../theme.dart';
import '../widgets/common.dart';
import '../widgets/version_picker.dart';

/// What each part is called in the line editor.
const _partNames = {Part.male: 'Him', Part.female: 'Her', Part.both: 'Both'};

/// A line's words for matching repeats: lowercase, letters and digits only.
/// Lines with the same words (a chorus sung again) are sung by the same voice.
String sameWords(String text) => text.toLowerCase().replaceAll(RegExp(r'[^\p{L}\p{M}\p{N}]+', unicode: true), '');

/// Who sings a solo song from search: the checked voice when it is male or
/// female, else as [soloSingerOf] tells.
Part soloSingerFor(Song song) => switch (song.catalog?.voices?.kind) {
  VoiceKind.male => Part.male,
  VoiceKind.female => Part.female,
  _ => soloSingerOf(song),
};

/// Each line's part as the user sees it: a solo's lines marked "both" belong
/// to its singer.
List<Part> shownParts(Song song) {
  final solo = song.isDuet ? null : soloSingerFor(song);
  return [for (final l in song.lines) solo != null && l.part == Part.both ? solo : l.part];
}

/// The warning for a song whose lines nobody has checked yet; null once checked.
String? partsWarning(Song song) {
  final voices = song.catalog?.voices;
  if (voices == null || voices.verified) return null;
  return voices.expected == VoiceKind.duet
      ? "This sounds like a duet, but Melody couldn't tell whose lines are whose. Mark who sings each line, then save."
      : "Melody guessed who sings each line. Play a line if you're not sure, fix any that are wrong, then save.";
}

/// "Who sings which line?" for a song from search (web `PartsEditor`): a
/// Him / Her / Both tag on each line (lines with the same words change
/// together), a play button to hear the line, and Save
/// (`PUT /api/songs/:id/parts`). Saving, even unchanged, confirms the lines,
/// which verifies the song. Pops with `true` once saved.
class PartsEditorScreen extends StatefulWidget {
  const PartsEditorScreen({super.key, required this.songId});

  final String songId;

  /// Replaced in tests.
  @visibleForTesting
  static WavPlayer Function() createPlayer = WavPlayer.new;

  @override
  State<PartsEditorScreen> createState() => _PartsEditorScreenState();
}

class _PartsEditorScreenState extends State<PartsEditorScreen> {
  /// The lines' parts as the song has them, and as edited here.
  List<Part> _initial = const [];
  List<Part> _parts = const [];
  bool _saving = false;
  Object? _error;

  WavPlayer? _player;
  String? _loadedUrl;
  StreamSubscription<void>? _completed;
  Timer? _lineEnd;

  /// The line that plays (or is loading).
  int? _playing;

  /// Bumped on every play and stop, so a slow load can't start a stale line.
  int _playGen = 0;

  @override
  void dispose() {
    _lineEnd?.cancel();
    _completed?.cancel();
    _player?.dispose();
    super.dispose();
  }

  /// Takes the song's parts when first seen or when its lines changed.
  void _sync(Song song) {
    if (_initial.length == song.lines.length && _parts.length == song.lines.length) return;
    _initial = shownParts(song);
    _parts = [..._initial];
  }

  bool get _changed {
    for (var i = 0; i < _parts.length; i++) {
      if (_parts[i] != _initial[i]) return true;
    }
    return false;
  }

  void _setPart(Song song, int i, Part part) {
    final key = sameWords(song.lines[i].text);
    HapticFeedback.selectionClick();
    setState(() {
      _parts = [
        for (var j = 0; j < _parts.length; j++)
          j == i || (key.isNotEmpty && sameWords(song.lines[j].text) == key) ? part : _parts[j],
      ];
    });
  }

  /// The original recording, else a vocal track.
  String? _audioUrl(Song song) {
    final a = song.audio;
    final url = a?.full ?? a?.maleVocal ?? a?.femaleVocal;
    return url == null ? null : AppScope.read(context).api.resolveMediaUrl(url);
  }

  void _stop() {
    _playGen++;
    _lineEnd?.cancel();
    _playing = null;
    unawaited(_player?.pause());
  }

  Future<void> _toggle(Song song, int i) async {
    if (_playing == i) {
      setState(_stop);
      return;
    }
    final url = _audioUrl(song);
    if (url == null) return;
    _stop();
    final gen = _playGen;
    setState(() => _playing = i);
    var player = _player;
    if (player == null) {
      player = _player = PartsEditorScreen.createPlayer();
      _completed = player.onComplete.listen((_) {
        if (mounted && _playing != null) setState(_stop);
      });
    }
    if (_loadedUrl != url) {
      final ok = await player.loadUrl(url);
      if (!mounted || gen != _playGen) return;
      if (!ok) {
        setState(() => _playing = null);
        ScaffoldMessenger.maybeOf(
          context,
        )?.showSnackBar(const SnackBar(content: Text("This line couldn't be played. Try again in a moment.")));
        return;
      }
      _loadedUrl = url;
    }
    final line = song.lines[i];
    await player.playFrom(Duration(milliseconds: line.startMs));
    // Stopped, or another line picked, while it was starting.
    if (!mounted || gen != _playGen) {
      if (_playing == null) await player.pause();
      return;
    }
    _lineEnd = Timer(Duration(milliseconds: math.max(500, line.endMs - line.startMs + 250)), () {
      if (mounted && gen == _playGen) setState(_stop);
    });
  }

  Future<void> _save(Song song) async {
    final store = AppScope.read(context);
    setState(() {
      _saving = true;
      _error = null;
    });
    if (_playing != null) _stop();
    try {
      final saved = await store.api.setSongParts(song.id, _parts);
      store.upsertSong(saved);
      if (!mounted) return;
      HapticFeedback.mediumImpact();
      Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) setState(() => _error = e);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final song = AppScope.of(context).songById(widget.songId);
    if (song == null) {
      return Scaffold(
        backgroundColor: c.bg,
        appBar: AppBar(backgroundColor: c.bg, elevation: 0, scrolledUnderElevation: 0),
        body: const EmptyState(icon: Icons.music_off_rounded, title: 'This song is no longer in your songs'),
      );
    }
    _sync(song);
    final changed = _changed;
    final verified = song.catalog?.voices?.verified ?? false;
    final warning = partsWarning(song);
    final canPlay = _audioUrl(song) != null;
    final error = _error;

    return Scaffold(
      backgroundColor: c.bg,
      appBar: AppBar(
        backgroundColor: c.bg,
        elevation: 0,
        scrolledUnderElevation: 0,
        title: const Text('Who sings which line?'),
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(AppSpacing.lg, AppSpacing.sm, AppSpacing.lg, AppSpacing.xl),
        children: [
          if (warning != null) ...[
            Notice(tone: NoticeTone.warn, child: Text(warning)),
            const SizedBox(height: AppSpacing.md),
          ],
          Text(
            'Tap a tag to change who sings the line. Lines with the same words change together.',
            style: context.text.bodyMedium?.copyWith(color: c.textMuted),
          ),
          const SizedBox(height: AppSpacing.md),
          for (var i = 0; i < song.lines.length; i++) ...[
            if (i > 0) Divider(height: 1, thickness: 0.5, color: c.separator),
            _LineRow(
              index: i,
              text: song.lines[i].text,
              part: _parts[i],
              playing: _playing == i,
              onPlay: canPlay ? () => _toggle(song, i) : null,
              onPart: _saving ? null : () => _setPart(song, i, nextPart(_parts[i])),
            ),
          ],
        ],
      ),
      bottomNavigationBar: !changed && verified && error == null
          ? null
          : DecoratedBox(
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
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (error != null) ...[
                        Notice(tone: NoticeTone.error, child: Text(errorText(error))),
                        const SizedBox(height: AppSpacing.sm),
                      ],
                      if (changed || !verified)
                        PrimaryButton(
                          label: changed ? 'Save' : 'These are right',
                          icon: Icons.check_rounded,
                          busy: _saving,
                          onPressed: _saving ? null : () => _save(song),
                        ),
                      if (changed) ...[
                        const SizedBox(height: AppSpacing.sm),
                        GhostButton(
                          label: 'Undo changes',
                          onPressed: _saving ? null : () => setState(() => _parts = [..._initial]),
                        ),
                      ],
                    ],
                  ),
                ),
              ),
            ),
    );
  }
}

/// One line: play, the words, and who sings it.
class _LineRow extends StatelessWidget {
  const _LineRow({
    required this.index,
    required this.text,
    required this.part,
    required this.playing,
    required this.onPlay,
    required this.onPart,
  });

  final int index;
  final String text;
  final Part part;
  final bool playing;
  final VoidCallback? onPlay;
  final VoidCallback? onPart;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.sm),
      child: Row(
        children: [
          if (onPlay != null) ...[
            IconButton.filledTonal(
              onPressed: onPlay,
              tooltip: playing ? 'Stop' : 'Play line ${index + 1}',
              style: IconButton.styleFrom(backgroundColor: c.fill, foregroundColor: c.text),
              icon: Icon(playing ? Icons.stop_rounded : Icons.play_arrow_rounded, size: 20),
            ),
            const SizedBox(width: AppSpacing.sm),
          ],
          Expanded(child: Text(text, style: context.text.bodyLarge)),
          const SizedBox(width: AppSpacing.sm),
          Semantics(
            button: true,
            label: 'Who sings line ${index + 1}',
            child: PartTag(part, label: _partNames[part], onTap: onPart),
          ),
        ],
      ),
    );
  }
}

/// Who sings the song (web `Singers`): the singers' names, or "Duet" /
/// "Male singer" / "Female singer", and "Checked" once the lines are confirmed.
class SongSingers extends StatelessWidget {
  const SongSingers({super.key, required this.song});

  final Song song;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final voices = song.catalog?.voices;
    // A duet whose lines aren't split yet is still a duet.
    final kind =
        voices?.expected ??
        voices?.kind ??
        (song.isDuet ? VoiceKind.duet : (soloSingerFor(song) == Part.female ? VoiceKind.female : VoiceKind.male));
    final names = voices?.singers ?? const <String>[];
    final who = names.isNotEmpty
        ? names.join(' & ')
        : switch (kind) {
            VoiceKind.duet => 'Duet',
            VoiceKind.male => 'Male singer',
            VoiceKind.female => 'Female singer',
          };
    final base = context.text.bodyLarge;
    return Wrap(
      spacing: AppSpacing.sm,
      runSpacing: 4,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        Text(who, style: base?.copyWith(fontWeight: FontWeight.w600)),
        if (names.isNotEmpty)
          Text('· ${kind == VoiceKind.duet ? 'Duet' : 'Solo'}', style: base?.copyWith(color: c.textMuted)),
        if (voices?.verified ?? false)
          Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.verified_rounded, size: 16, color: c.success),
              const SizedBox(width: 4),
              Text(
                'Checked',
                style: context.text.bodyMedium?.copyWith(color: c.success, fontWeight: FontWeight.w500),
              ),
            ],
          ),
      ],
    );
  }
}

/// "Who sings which line?" on the catalog song page: a warning while the
/// lines are unchecked, and a button to the [PartsEditorScreen].
class LinePartsSection extends StatelessWidget {
  const LinePartsSection({super.key, required this.song, this.onSaved});

  final Song song;

  /// After the editor saved the lines (who sings the song may have changed).
  final VoidCallback? onSaved;

  Future<void> _open(BuildContext context) async {
    final saved = await pushPage<bool>(context, PartsEditorScreen(songId: song.id));
    if (saved == true) onSaved?.call();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final warning = partsWarning(song);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text('Who sings which line?', style: context.text.titleLarge),
        const SizedBox(height: AppSpacing.md),
        if (warning != null)
          Notice(tone: NoticeTone.warn, child: Text(warning))
        else
          Text(
            'Each line is marked with who sings it. If any are wrong, you can fix them.',
            style: context.text.bodyMedium?.copyWith(color: c.textMuted),
          ),
        const SizedBox(height: AppSpacing.md),
        GhostButton(
          label: 'Check the lines',
          icon: Icons.record_voice_over_rounded,
          height: 44,
          onPressed: () => _open(context),
        ),
      ],
    );
  }
}
