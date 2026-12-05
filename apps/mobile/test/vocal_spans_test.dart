// Mirrors the ownVocalSpans test in packages/shared/src/shared.test.ts.
import 'package:flutter_test/flutter_test.dart';
import 'package:songmate/core/core.dart';
import 'package:songmate/core/vocal_spans.dart';

LyricLine line(Part part, int startMs, int endMs) => LyricLine(
  id: '${part.name}-$startMs',
  section: SectionKind.verse,
  text: 'la',
  part: part,
  startMs: startMs,
  endMs: endMs,
  notes: const [],
);

void main() {
  test("ownVocalSpans: the user's lines with room either side, never into a partner line", () {
    final lines = [
      line(Part.both, 5000, 6000),
      line(Part.male, 2100, 3000),
      line(Part.female, 1200, 2000),
      line(Part.male, 0, 1000),
      line(Part.male, 3200, 4000),
      line(Part.male, 7000, 7000), // untimed, ignored
    ];
    // Unsorted input; cut short at the partner line; joined across a short gap; "both" lines are the user's too.
    expect(ownVocalSpans(lines, SingChoice.male), [
      (startMs: 0, endMs: 1200),
      (startMs: 2000, endMs: 4250),
      (startMs: 4850, endMs: 6250),
    ]);
    expect(ownVocalSpans(lines, SingChoice.female), [(startMs: 1050, endMs: 2100), (startMs: 4850, endMs: 6250)]);
    // Close lines with a partner line between them stay apart.
    final tight = [line(Part.male, 0, 1000), line(Part.female, 1050, 1150), line(Part.male, 1200, 2000)];
    expect(ownVocalSpans(tight, SingChoice.male), [(startMs: 0, endMs: 1050), (startMs: 1150, endMs: 2250)]);
    // Singing the whole song: one span over everything.
    expect(ownVocalSpans(tight, SingChoice.solo), [(startMs: 0, endMs: 2250)]);
    expect(ownVocalSpans(const [], SingChoice.male), isEmpty);
  });
}
