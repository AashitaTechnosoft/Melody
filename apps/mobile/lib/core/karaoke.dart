// What the Sing screen shows at a moment of the song, kept apart from the
// widgets so it can be tested without audio.
import 'dart:math' as math;

import 'types.dart';
import 'words.dart';

/// A gap before a line at least this long gets lead-in dots.
const leadInGapMs = 4000;

/// A gap longer than this shows "Instrumental" with a countdown.
const instrumentalGapMs = 8000;

/// After a gap the next line comes up at least this long before it is sung.
const showAheadMs = 3000;

/// A line stays up this long after it ends (singers hold on)...
const _holdMs = 150;

/// ...but gives way this long before the next one starts.
const _yieldMs = 250;

/// One beat of [bpm] in song ms for the lead-in dots: a slow count on fast
/// songs (halved until it is at least 450 ms), 750 ms without a usable bpm.
double leadInBeatMs(num bpm) {
  if (bpm < 40 || bpm > 300) return 750;
  var beat = 60000 / bpm;
  while (beat < 450) {
    beat *= 2;
  }
  return beat;
}

/// What the lyrics show at one moment: [focus] large (or the instrumental
/// panel when [instrumental] is set), [prev] faded above, [next] dimmed below.
class KaraokeView {
  const KaraokeView({this.focus = -1, this.prev = -1, this.next = const [], this.instrumental, this.dots = 0});

  /// Index into the song's lines; -1 for none.
  final int focus;
  final int prev;
  final List<int> next;

  /// The break between lines, in song ms: the panel counts down to [to],
  /// when the next line comes up.
  final ({int from, int to})? instrumental;

  /// Lead-in dots left before [focus]'s first word (0 to 3).
  final int dots;

  @override
  bool operator ==(Object other) =>
      other is KaraokeView &&
      other.focus == focus &&
      other.prev == prev &&
      other.instrumental == instrumental &&
      other.dots == dots &&
      other.next.length == next.length &&
      Iterable<int>.generate(next.length).every((i) => other.next[i] == next[i]);

  @override
  int get hashCode => Object.hash(focus, prev, instrumental, dots, Object.hashAll(next));

  @override
  String toString() => 'KaraokeView(focus: $focus, prev: $prev, next: $next, instrumental: $instrumental, dots: $dots)';
}

/// Works out the [KaraokeView] at song time [t] (lyrics time: the audio as
/// heard, less the song's lyrics offset). [words] are the lines' word
/// timings (the first word, not the line, is where singing starts).
KaraokeView karaokeView(List<LyricLine> lines, List<List<WordTiming>> words, double t, {required double beatMs}) {
  final timed = [
    for (var i = 0; i < lines.length; i++)
      if (lines[i].endMs > lines[i].startMs) i,
  ];
  if (timed.isEmpty) {
    // Nothing timed: show the words as they come, top first.
    return KaraokeView(focus: lines.isEmpty ? -1 : 0, next: [for (var i = 1; i < math.min(3, lines.length); i++) i]);
  }
  int first(int i) => i < words.length && words[i].isNotEmpty ? words[i].first.startMs : lines[i].startMs;

  // The line being sung, or the one to get ready for: moves on as soon as a
  // line is over, so there is time to read the next one before it starts.
  var k = timed.length - 1;
  for (var j = 0; j < timed.length - 1; j++) {
    if (t < math.min(lines[timed[j]].endMs + _holdMs, first(timed[j + 1]) - _yieldMs)) {
      k = j;
      break;
    }
  }
  final focus = timed[k];
  final prev = k > 0 ? timed[k - 1] : -1;
  List<int> after(int from) => timed.skip(from + 1).take(2).toList();

  final start = first(focus);
  if (t >= start) return KaraokeView(focus: focus, prev: prev, next: after(k));

  final gapFrom = prev < 0 ? 0 : lines[prev].endMs;
  final gap = start - gapFrom;
  // Long enough for three dots and a moment to read the line first.
  final ahead = math.max(showAheadMs, (3 * beatMs + 500).round());
  if (gap > instrumentalGapMs && t < start - ahead) {
    return KaraokeView(
      prev: prev,
      next: [focus, ...after(k).take(1)],
      instrumental: (from: gapFrom, to: start - ahead),
    );
  }
  final dots = gap >= leadInGapMs ? ((start - t) / beatMs).ceil().clamp(1, 3) : 0;
  return KaraokeView(focus: focus, prev: prev, next: after(k), dots: dots);
}

/// How far to move the song clock towards the player's position, given the
/// [drift] (player minus clock, ms) now and at the last check. Small drifts
/// are glided out so the words never jump; a big one is trusted only when
/// it was there last time too (a stall or a seek), then jumped at once.
double clockNudge(double drift, double lastDrift) {
  if (drift.abs() < 12) return 0;
  if (drift.abs() < 250) return drift * 0.5;
  final again = lastDrift.abs() >= 250 && lastDrift.sign == drift.sign;
  return again ? drift : 0;
}
