// Dart port of ownVocalSpans in packages/shared/src/scoring.ts.
import 'scoring.dart';
import 'types.dart';

/// Room kept at the guide level before and after the user's own lines (singers come in early and hold on).
const ownVocalPreMs = 150;
const ownVocalPostMs = 250;

/// The user's spans this close together, with no partner line between them, are joined.
const _ownVocalJoinMs = 300;

/// A stretch of song time, in ms: [startMs, endMs).
typedef VocalSpan = ({int startMs, int endMs});

/// Songs from search have one vocal track, so when the user sings one part of a duet the players turn
/// that vocal down to the guide level during these spans and leave it full elsewhere: the user's lines,
/// a little either side but never into a partner's line, joined across short gaps. Sorted, apart.
List<VocalSpan> ownVocalSpans(List<LyricLine> lines, SingChoice choice) {
  final timed = lines.where((l) => l.endMs > l.startMs).toList()..sort((a, b) => a.startMs.compareTo(b.startMs));
  final partner = timed.where((l) => !isUserLine(l.part, choice)).toList();
  final spans = <VocalSpan>[];
  for (final l in timed) {
    if (!isUserLine(l.part, choice)) continue;
    var before = 0;
    int? after;
    for (final p in partner) {
      if (p.endMs <= l.startMs && p.endMs > before) before = p.endMs;
      if (p.startMs >= l.endMs && (after == null || p.startMs < after)) after = p.startMs;
    }
    final startMs = l.startMs - ownVocalPreMs > before ? l.startMs - ownVocalPreMs : before;
    final padded = l.endMs + ownVocalPostMs;
    final endMs = after != null && after < padded ? after : padded;
    final last = spans.lastOrNull;
    final partnerBetween = last != null && partner.any((p) => p.startMs < startMs && p.endMs > last.endMs);
    if (last != null && startMs - last.endMs <= _ownVocalJoinMs && !partnerBetween) {
      spans[spans.length - 1] = (startMs: last.startMs, endMs: endMs > last.endMs ? endMs : last.endMs);
    } else {
      spans.add((startMs: startMs, endMs: endMs));
    }
  }
  return spans;
}
