// The Sing screen's karaoke lyrics: what shows when, the clock, the sync settings.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:songmate/api/kv_store.dart';
import 'package:songmate/core/core.dart';
import 'package:songmate/core/karaoke.dart';
import 'package:songmate/state/sing_sync.dart';
import 'package:songmate/ui/theme.dart';
import 'package:songmate/ui/widgets/karaoke_lyrics.dart';
import 'package:songmate/ui/widgets/sync_panel.dart';
import 'package:songmate/ui/widgets/typed_line.dart';

LyricLine _line(int i, int startMs, int endMs, {Part part = Part.male, List<LineWord>? words}) => LyricLine(
  id: 'l$i',
  section: SectionKind.verse,
  text: 'Line $i words',
  part: part,
  startMs: startMs,
  endMs: endMs,
  notes: const [],
  words: words,
);

// An intro of 10 s, two lines back to back, a 5 s gap, a 12 s break, then the last line.
final _lines = [
  _line(0, 10000, 13000),
  _line(1, 13100, 16000, part: Part.female),
  _line(2, 21000, 24000, part: Part.both),
  _line(3, 36000, 39000),
  _line(4, 39500, 42000),
];

const _beat = 600.0;

KaraokeView _at(double t, [List<LyricLine>? lines]) {
  final ls = lines ?? _lines;
  return karaokeView(ls, [for (final l in ls) wordTimings(l)], t, beatMs: _beat);
}

void main() {
  setUpAll(() => useGoogleFonts = false);

  group('karaokeView', () {
    test('a long intro is an instrumental break, counting down to when the first line comes up', () {
      final v = _at(1000);
      expect(v.focus, -1);
      expect(v.instrumental, (from: 0, to: 10000 - 3000));
      expect(v.next, [0, 1]);
      expect(v.prev, -1);
    });

    test('the first line comes up 3 s ahead with three dots, one going each beat, the last at the first word', () {
      expect(_at(7000), const KaraokeView(focus: 0, next: [1, 2], dots: 3));
      expect(_at(10000 - 2 * _beat - 1).dots, 3);
      expect(_at(10000 - 2 * _beat + 1).dots, 2);
      expect(_at(10000 - _beat + 1).dots, 1);
      expect(_at(9999).dots, 1);
      expect(_at(10000).dots, 0);
    });

    test('while a line is sung: it is large, the one before above, the next two below', () {
      expect(_at(14000), const KaraokeView(focus: 1, prev: 0, next: [2, 3]));
    });

    test('the next line comes up as soon as one ends, with dots after a gap of 4 s or more', () {
      // Back to back: line 1 is up before line 0 has quite finished.
      expect(_at(12900).focus, 1);
      expect(_at(12900).dots, 0);
      // 5 s gap: line 2 is up just after line 1, well over 3 s ahead, with dots.
      final v = _at(16200);
      expect(v.focus, 2);
      expect(v.prev, 1);
      expect(v.dots, 3);
      expect(v.instrumental, isNull);
    });

    test('a break over 8 s shows Instrumental, with the line before above and the next below', () {
      final v = _at(28000);
      expect(v.instrumental, (from: 24000, to: 36000 - 3000));
      expect(v.prev, 2);
      expect(v.next, [3, 4]);
      expect(_at(33100).focus, 3);
    });

    test('a slow beat brings the line up earlier, so the three dots still fit', () {
      final ls = [_line(0, 20000, 22000)];
      KaraokeView at(double t) => karaokeView(ls, [for (final l in ls) wordTimings(l)], t, beatMs: 1200);
      expect(at(15000).instrumental, (from: 0, to: 20000 - 4100));
      expect(at(16000), const KaraokeView(focus: 0, dots: 3));
    });

    test('dots count to the first sung word, not to the line start', () {
      final ls = [
        _line(
          0,
          10000,
          13000,
          words: const [
            LineWord(startMs: 10800, endMs: 11500),
            LineWord(startMs: 11500, endMs: 12000),
            LineWord(startMs: 12000, endMs: 13000),
          ],
        ),
      ];
      expect(karaokeView(ls, [for (final l in ls) wordTimings(l)], 10500, beatMs: _beat).dots, 1);
      expect(karaokeView(ls, [for (final l in ls) wordTimings(l)], 10800, beatMs: _beat).dots, 0);
    });

    test('after the last line it stays up; untimed lyrics show from the top', () {
      expect(_at(60000), const KaraokeView(focus: 4, prev: 3));
      final untimed = [_line(0, 0, 0), _line(1, 0, 0), _line(2, 0, 0), _line(3, 0, 0)];
      expect(_at(5000, untimed), const KaraokeView(focus: 0, next: [1, 2]));
    });
  });

  test('lead-in beat: the song bpm, slowed on fast songs, 750 ms without one', () {
    expect(leadInBeatMs(100), 600);
    expect(leadInBeatMs(180), closeTo(666.7, 0.1));
    expect(leadInBeatMs(0), 750);
  });

  test('clockNudge glides out small drift and follows a big one only when it is seen twice', () {
    expect(clockNudge(8, 0), 0);
    expect(clockNudge(-100, 0), -50);
    expect(clockNudge(600, 0), 0);
    expect(clockNudge(600, 550), 600);
    expect(clockNudge(-600, 550), 0);
  });

  test('sync settings: lyrics offset per song, headphones delay per phone, kept in range', () async {
    final kv = MemoryKeyValueStore();
    final sync = SingSync(kv);
    expect(await sync.lyricsOffsetMs('s1'), 0);
    await sync.setLyricsOffsetMs('s1', 250);
    await sync.setHeadphonesDelayMs(SingSync.bluetoothMs);
    expect(await sync.lyricsOffsetMs('s1'), 250);
    expect(await sync.lyricsOffsetMs('s2'), 0);
    expect(await SingSync(kv).headphonesDelayMs(), 200);
    kv.values[SingSync.lyricsOffsetKey('s2')] = '-9000';
    expect(await sync.lyricsOffsetMs('s2'), -2000);
    await sync.setLyricsOffsetMs('s1', 0);
    expect(kv.values.containsKey(SingSync.lyricsOffsetKey('s1')), isFalse);
  });

  group('KaraokeLyrics', () {
    Future<ValueNotifier<double>> pump(WidgetTester tester, {bool isDuet = false, SingChoice choice = SingChoice.solo}) async {
      final now = ValueNotifier<double>(0);
      addTearDown(now.dispose);
      await tester.pumpWidget(
        MaterialApp(
          theme: buildTheme(Brightness.dark),
          home: Scaffold(
            body: SizedBox(
              width: 390,
              height: 420,
              child: KaraokeLyrics(
                lines: _lines,
                words: [for (final l in _lines) wordTimings(l)],
                now: now,
                choice: choice,
                isDuet: isDuet,
                beatMs: _beat,
                fromSearch: true,
              ),
            ),
          ),
        ),
      );
      return now;
    }

    testWidgets('shows the break, then the line with its dots, then fills it in time', (tester) async {
      final now = await pump(tester);
      expect(find.text('♪ Instrumental'), findsOneWidget);
      expect(find.text('Line 0 words'), findsOneWidget); // next, dimmed below

      now.value = 8000;
      await tester.pumpAndSettle();
      expect(find.text('♪ Instrumental'), findsNothing);
      expect(find.bySemanticsLabel('Get ready'), findsOneWidget);
      expect(find.byType(TypedLine), findsOneWidget);

      now.value = 14000;
      await tester.pumpAndSettle();
      expect(find.bySemanticsLabel('Get ready'), findsNothing);
      // Line 1 large, line 0 above, lines 2 and 3 below.
      for (final t in ['Line 0 words', 'Line 2 words', 'Line 3 words']) {
        expect(find.text(t), findsOneWidget);
      }
      expect(find.bySemanticsLabel('Line 1 words'), findsOneWidget);
      expect(find.text('Line 4 words'), findsNothing);
      expect(tester.takeException(), isNull);
    });

    testWidgets('duets say whose line it is', (tester) async {
      final now = await pump(tester, isDuet: true, choice: SingChoice.male);
      now.value = 11000;
      await tester.pumpAndSettle();
      expect(find.text('Your part'), findsOneWidget);
      now.value = 14000;
      await tester.pumpAndSettle();
      expect(find.text('Original · Female'), findsOneWidget);
      now.value = 22000;
      await tester.pumpAndSettle();
      expect(find.text('Together'), findsOneWidget);
    });

    testWidgets('a long line wraps without overflowing a small screen', (tester) async {
      final now = ValueNotifier<double>(11000);
      addTearDown(now.dispose);
      final long = [
        LyricLine(
          id: 'x',
          section: SectionKind.verse,
          text: List.filled(30, 'तुम ही हो').join(' '),
          part: Part.male,
          startMs: 10000,
          endMs: 20000,
          notes: const [],
        ),
        ..._lines.skip(1),
      ];
      await tester.pumpWidget(
        MaterialApp(
          home: Center(
            child: SizedBox(
              width: 320,
              height: 200,
              child: KaraokeLyrics(
                lines: long,
                words: [for (final l in long) wordTimings(l)],
                now: now,
                choice: SingChoice.solo,
                isDuet: false,
                beatMs: _beat,
              ),
            ),
          ),
        ),
      );
      expect(tester.takeException(), isNull);
    });
  });

  testWidgets('sync panel moves the lyrics in 50 ms steps and has a Bluetooth preset', (tester) async {
    final offsets = <int>[];
    final delays = <int>[];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SyncPanel(lyricsOffsetMs: 100, headphonesMs: 0, onLyricsOffset: offsets.add, onHeadphones: delays.add),
        ),
      ),
    );
    expect(find.text('100 ms later'), findsOneWidget);
    await tester.tap(find.byTooltip('Later'));
    await tester.tap(find.byTooltip('Earlier'));
    await tester.tap(find.text('Reset'));
    await tester.tap(find.text('Bluetooth ~200 ms'));
    expect(offsets, [150, 50, 0]);
    expect(delays, [200]);
    expect(SyncPanel.offsetLabel(-2000), '2000 ms earlier');
    expect(SyncPanel.offsetLabel(0), 'On time');
  });
}
