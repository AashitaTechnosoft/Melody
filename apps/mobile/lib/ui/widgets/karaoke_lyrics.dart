import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../core/core.dart';
import '../../core/karaoke.dart';
import '../theme.dart';
import 'typed_line.dart';

/// The Sing screen's lyrics, karaoke style: the line being sung large and
/// filling in time, the line before faded above, the next two dimmed below.
/// Lead-in dots count down to a line after a gap, and a long break shows
/// "Instrumental" with a bar running down to the next line.
///
/// [now] is lyrics time: the song as heard, less the song's lyrics offset.
class KaraokeLyrics extends StatefulWidget {
  const KaraokeLyrics({
    super.key,
    required this.lines,
    required this.words,
    required this.now,
    required this.choice,
    required this.isDuet,
    required this.beatMs,
    this.fromSearch = false,
    this.loopLineId,
  });

  final List<LyricLine> lines;

  /// Word timings, one list per line.
  final List<List<WordTiming>> words;
  final ValueListenable<double> now;
  final SingChoice choice;
  final bool isDuet;

  /// One lead-in dot, in song ms (see [leadInBeatMs]).
  final double beatMs;

  /// The partner's lines are the original singer's, not the AI's.
  final bool fromSearch;
  final String? loopLineId;

  @override
  State<KaraokeLyrics> createState() => _KaraokeLyricsState();
}

class _KaraokeLyricsState extends State<KaraokeLyrics> {
  late KaraokeView _view = _compute();

  KaraokeView _compute() => karaokeView(widget.lines, widget.words, widget.now.value, beatMs: widget.beatMs);

  @override
  void initState() {
    super.initState();
    widget.now.addListener(_onNow);
  }

  @override
  void didUpdateWidget(KaraokeLyrics old) {
    super.didUpdateWidget(old);
    if (old.now != widget.now) {
      old.now.removeListener(_onNow);
      widget.now.addListener(_onNow);
    }
    _view = _compute();
  }

  /// Rebuilds only when what is shown changes; the fill and the countdown
  /// bar repaint on their own every frame.
  void _onNow() {
    final v = _compute();
    if (v != _view) setState(() => _view = v);
  }

  @override
  void dispose() {
    widget.now.removeListener(_onNow);
    super.dispose();
  }

  bool _mine(LyricLine l) => isUserLine(l.part, widget.choice);

  @override
  Widget build(BuildContext context) {
    final v = _view;
    final key = ValueKey((v.focus, v.instrumental != null));
    return ClipRect(
      child: SingleChildScrollView(
        physics: const NeverScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(20, 16, 20, 16),
        child: AnimatedSwitcher(
          duration: const Duration(milliseconds: 280),
          switchInCurve: Curves.easeOutCubic,
          switchOutCurve: Curves.easeInCubic,
          layoutBuilder: (current, previous) =>
              Stack(alignment: Alignment.topLeft, children: [...previous, ?current]),
          // The new lines come up from below, the old ones leave upwards.
          transitionBuilder: (child, anim) => FadeTransition(
            opacity: anim,
            child: SlideTransition(
              position: Tween(begin: Offset(0, child.key == key ? 0.08 : -0.08), end: Offset.zero).animate(anim),
              child: child,
            ),
          ),
          child: Column(
            key: key,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              // Kept as tall when empty, so the big line stays put.
              ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 30),
                child: v.prev >= 0 ? _otherLine(v.prev, past: true) : null,
              ),
              const SizedBox(height: 10),
              if (v.instrumental case final gap?)
                _instrumental(gap)
              else if (v.focus >= 0)
                _focusLine(v.focus, v.dots),
              const SizedBox(height: 14),
              for (final (n, i) in v.next.indexed)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: _otherLine(i, dim: n == 0 ? 0.62 : 0.38),
                ),
            ],
          ),
        ),
      ),
    );
  }

  /// The colour bar down the left of a duet line: who sings it.
  Widget _partBar(LyricLine l, Widget child, {double alpha = 1}) {
    if (!widget.isDuet) return child;
    return Container(
      padding: const EdgeInsets.only(left: 12),
      decoration: BoxDecoration(
        border: Border(left: BorderSide(color: context.colors.part(l.part).withValues(alpha: alpha), width: 3)),
      ),
      child: child,
    );
  }

  Widget _focusLine(int i, int dots) {
    final c = context.colors;
    final l = widget.lines[i];
    final mine = _mine(l);
    final fill = widget.isDuet ? c.part(l.part) : c.accent;
    final style = (context.text.headlineMedium ?? const TextStyle(fontSize: 28)).copyWith(
      fontWeight: FontWeight.w700,
      height: 1.25,
    );
    final words = i < widget.words.length ? widget.words[i] : const <WordTiming>[];
    final text = words.isEmpty
        ? Text(l.text, style: style.copyWith(color: mine ? c.text : c.textMuted))
        : TypedLine(
            key: ValueKey(l.id),
            words: words,
            now: widget.now,
            style: style,
            // Your lines bright; the partner's dimmed, still filling in time.
            color: mine ? fill : fill.withValues(alpha: 0.7),
            textColor: mine ? c.text : c.textMuted,
          );
    return _partBar(
      l,
      Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            height: 22,
            child: Row(
              children: [
                if (dots > 0) ...[_LeadInDots(left: dots, color: fill), const SizedBox(width: 10)],
                if (widget.isDuet) Flexible(child: _partTag(l, mine)),
                const Spacer(),
                if (l.id == widget.loopLineId) Icon(Icons.repeat_rounded, size: 16, color: c.accent),
              ],
            ),
          ),
          const SizedBox(height: 4),
          text,
        ],
      ),
    );
  }

  Widget _partTag(LyricLine l, bool mine) {
    final c = context.colors;
    final color = c.part(l.part);
    final label = mine
        ? (l.part == Part.both
              ? 'Together'
              : widget.choice == SingChoice.both
              ? partLabel[l.part]!
              : 'Your part')
        : '${widget.fromSearch ? 'Original' : 'AI'} · ${partLabel[l.part]}';
    return Text(
      label,
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
      style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: mine ? color : c.textFaint),
    );
  }

  /// A line around the big one: faded when [past], else dimmed by [dim].
  Widget _otherLine(int i, {bool past = false, double dim = 1}) {
    final c = context.colors;
    final l = widget.lines[i];
    final mine = _mine(l);
    final base = past ? context.text.titleMedium : context.text.titleLarge;
    final color = past
        ? c.textMuted
        : !widget.isDuet || mine
        ? c.text
        : c.part(l.part);
    return Opacity(
      opacity: past ? 0.45 : dim * (mine ? 1 : 0.75),
      child: _partBar(
        l,
        Text(
          l.text,
          maxLines: past ? 2 : 3,
          overflow: TextOverflow.ellipsis,
          style: base?.copyWith(fontWeight: FontWeight.w600, height: 1.25, color: color),
        ),
        alpha: mine ? 1 : 0.5,
      ),
    );
  }

  Widget _instrumental(({int from, int to}) gap) {
    final c = context.colors;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SizedBox(height: 22),
        Text(
          '♪ Instrumental',
          style: context.text.headlineSmall?.copyWith(fontWeight: FontWeight.w600, color: c.textMuted),
        ),
        const SizedBox(height: 12),
        // Runs down to when the next line comes up.
        SizedBox(
          height: 3,
          child: ValueListenableBuilder<double>(
            valueListenable: widget.now,
            builder: (context, t, _) {
              final left = ((gap.to - t) / (gap.to - gap.from).clamp(1, double.infinity)).clamp(0.0, 1.0);
              return Stack(
                children: [
                  Container(
                    decoration: BoxDecoration(color: c.border, borderRadius: BorderRadius.circular(AppRadius.xs)),
                  ),
                  FractionallySizedBox(
                    widthFactor: left.toDouble(),
                    child: Container(
                      decoration: BoxDecoration(color: c.accent, borderRadius: BorderRadius.circular(AppRadius.xs)),
                    ),
                  ),
                ],
              );
            },
          ),
        ),
      ],
    );
  }
}

/// Three dots before a line after a gap: one goes on each beat, the last
/// just as the first word is sung.
class _LeadInDots extends StatelessWidget {
  const _LeadInDots({required this.left, required this.color});

  final int left;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: 'Get ready',
      excludeSemantics: true,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (var k = 0; k < 3; k++)
            Padding(
              padding: const EdgeInsets.only(right: 6),
              child: AnimatedOpacity(
                key: ValueKey('dot$k'),
                duration: const Duration(milliseconds: 120),
                opacity: k >= 3 - left ? 1 : 0,
                child: Container(
                  width: 10,
                  height: 10,
                  decoration: BoxDecoration(color: color, shape: BoxShape.circle),
                ),
              ),
            ),
        ],
      ),
    );
  }
}
