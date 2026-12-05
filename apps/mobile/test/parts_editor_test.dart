import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:audioplayers/audioplayers.dart' show PlayerState;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:songmate/api/api_client.dart';
import 'package:songmate/audio/wav_player.dart';
import 'package:songmate/core/core.dart';
import 'package:songmate/state/app_store.dart';
import 'package:songmate/ui/screens/parts_editor_screen.dart';
import 'package:songmate/ui/theme.dart';

import 'song_fixtures.dart';

http.Response _json(Object body, [int status = 200]) =>
    http.Response(jsonEncode(body), status, headers: {'content-type': 'application/json'});

/// A catalog song with these lines (text, part) and [voices].
Map<String, dynamic> _song({
  required bool isDuet,
  required List<(String, String)> lines,
  Map<String, dynamic>? voices,
  Map<String, dynamic>? audio,
}) {
  final j = songJson(isDuet: isDuet, parts: [for (final l in lines) l.$2], audio: audio);
  final ls = j['lines'] as List;
  for (var i = 0; i < lines.length; i++) {
    (ls[i] as Map<String, dynamic>)['text'] = lines[i].$1;
  }
  if (voices != null) (j['catalog'] as Map<String, dynamic>)['voices'] = voices;
  return j;
}

class _FakePlayer implements WavPlayer {
  final loads = <String>[];
  final plays = <Duration>[];
  var pauses = 0;

  @override
  bool get takesFocus => true;
  @override
  bool get isLoaded => loads.isNotEmpty;
  @override
  Stream<void> get onComplete => const Stream.empty();
  @override
  Stream<PlayerState> get onStateChanged => const Stream.empty();
  @override
  Future<bool> loadUrl(String url) async {
    loads.add(url);
    return true;
  }

  @override
  Future<void> playFrom(Duration position) async => plays.add(position);
  @override
  Future<void> pause() async => pauses++;
  @override
  Future<void> stop() async {}
  @override
  Future<void> dispose() async {}
  @override
  Future<void> load(Uint8List wav) async {}
  @override
  Future<void> seek(Duration position) async {}
  @override
  Future<void> setVolume(double v) async {}
  @override
  Future<Duration?> position() async => null;
}

void main() {
  setUpAll(() => useGoogleFonts = false);

  group('sameWords', () {
    test('compares lowercase letters and digits only', () {
      expect(sameWords('Tum, hi ho!'), sameWords('TUM HI HO'));
      expect(sameWords('Tum hi ho 2'), isNot(sameWords('Tum hi ho')));
      expect(sameWords('तुम ही हो'), sameWords('तुम  ही हो…'));
    });
  });

  group('shownParts', () {
    test("a solo's lines marked both belong to its singer", () {
      final s = Song.fromJson(
        _song(
          isDuet: false,
          lines: [('a', 'both'), ('b', 'both')],
          voices: {'kind': 'female', 'singers': <String>[], 'verified': false},
        ),
      );
      expect(shownParts(s), [Part.female, Part.female]);
    });

    test("a duet's both lines stay both", () {
      final s = Song.fromJson(_song(isDuet: true, lines: [('a', 'both'), ('b', 'male')]));
      expect(shownParts(s), [Part.both, Part.male]);
    });
  });

  group('Who sings which line?', () {
    late _FakePlayer player;
    late List<http.Request> requests;
    late int saves;
    late http.Response Function(http.Request) onPut;

    setUp(() {
      player = _FakePlayer();
      PartsEditorScreen.createPlayer = () => player;
      requests = [];
      saves = 0;
    });
    tearDown(() => PartsEditorScreen.createPlayer = WavPlayer.new);

    Future<AppStore> pump(WidgetTester tester, Map<String, dynamic> song) async {
      tester.view.physicalSize = const Size(1000, 2400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final store = AppStore(
        api: ApiClient(
          baseUrl: 'http://api.test',
          httpClient: MockClient((req) async {
            requests.add(req);
            if (req.method == 'PUT' && req.url.path == '/api/songs/s1/parts') return onPut(req);
            return _json({
              'error': {'code': 'not_found', 'message': 'Not found'},
            }, 404);
          }),
        ),
      );
      store.upsertSong(Song.fromJson(song));
      // As in the app: the store sits above the navigator, so pushed pages see it.
      await tester.pumpWidget(
        AppScope(
          store: store,
          child: MaterialApp(
            theme: buildTheme(Brightness.light),
            home: Scaffold(
              body: ListenableBuilder(
                listenable: store,
                builder: (context, _) {
                  final s = store.songById('s1')!;
                  return ListView(children: [SongSingers(song: s), LinePartsSection(song: s, onSaved: () => saves++)]);
                },
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      return store;
    }

    testWidgets('an unsplit duet: warns, repeats change together, Save verifies', (tester) async {
      final lines = [('Tum hi ho', 'male'), ('Kya karoon', 'female'), ('Tum, hi ho!', 'male')];
      final duet = {
        'kind': 'duet',
        'singers': ['Arijit Singh', 'Shreya Ghoshal'],
        'verified': false,
        'expected': 'duet',
      };
      final store = await pump(tester, _song(isDuet: true, lines: lines, voices: duet));
      onPut = (req) {
        final parts = (jsonDecode(req.body) as Map)['parts'] as List;
        return _json(
          _song(
            isDuet: true,
            lines: [for (var i = 0; i < lines.length; i++) (lines[i].$1, parts[i] as String)],
            voices: {...duet, 'verified': true}..remove('expected'),
          ),
        );
      };

      expect(find.text('Arijit Singh & Shreya Ghoshal'), findsOneWidget);
      expect(find.text('· Duet'), findsOneWidget);
      expect(find.text('Checked'), findsNothing);
      expect(find.textContaining("couldn't tell whose lines are whose"), findsOneWidget);

      await tester.tap(find.text('Check the lines'));
      await tester.pumpAndSettle();
      expect(find.text('These are right'), findsOneWidget);
      expect(find.text('Him'), findsNWidgets(2));

      await tester.tap(find.text('Him').first);
      await tester.pump();
      // The repeated line changed with it.
      expect(find.text('Him'), findsNothing);
      expect(find.text('Her'), findsNWidgets(3));
      expect(find.text('Save'), findsOneWidget);
      expect(find.text('Undo changes'), findsOneWidget);

      await tester.tap(find.text('Save'));
      await tester.pumpAndSettle();
      final put = requests.singleWhere((r) => r.method == 'PUT');
      expect(jsonDecode(put.body), {
        'parts': ['female', 'female', 'female'],
      });
      final saved = store.songById('s1')!;
      expect(saved.lines.map((l) => l.part), everyElement(Part.female));
      expect(saved.catalog?.voices?.verified, isTrue);
      // Back on the song page, now checked.
      expect(saves, 1);
      expect(find.text('Checked'), findsOneWidget);
      expect(find.textContaining("couldn't tell whose lines are whose"), findsNothing);
    });

    testWidgets('a solo: both lines show as the singer, and a line plays from its start', (tester) async {
      await pump(
        tester,
        _song(
          isDuet: false,
          lines: [('Line one', 'both'), ('Line two', 'both')],
          voices: {'kind': 'male', 'singers': <String>[], 'verified': false},
          audio: {'instrumental': '/i.mp3', 'maleVocal': '/m.mp3', 'full': '/full.mp3'},
        ),
      );
      expect(find.text('Male singer'), findsOneWidget);
      expect(find.textContaining('Melody guessed who sings each line'), findsOneWidget);

      await tester.tap(find.text('Check the lines'));
      await tester.pumpAndSettle();
      expect(find.text('Him'), findsNWidgets(2));
      expect(find.text('Both'), findsNothing);
      expect(find.text('These are right'), findsOneWidget);

      await tester.tap(find.byTooltip('Play line 2'));
      await tester.pump();
      expect(player.loads, ['http://api.test/full.mp3']);
      expect(player.plays, [const Duration(milliseconds: 4000)]);
      expect(find.byTooltip('Stop'), findsOneWidget);

      // Stops by itself at the end of the line.
      await tester.pump(const Duration(seconds: 4));
      expect(find.byTooltip('Stop'), findsNothing);
      expect(player.pauses, greaterThan(0));
    });

    testWidgets('a checked song with nothing changed offers no save', (tester) async {
      await pump(
        tester,
        _song(
          isDuet: false,
          lines: [('Line one', 'female')],
          voices: {
            'kind': 'female',
            'singers': ['Shreya Ghoshal'],
            'verified': true,
          },
        ),
      );
      expect(find.text('Shreya Ghoshal'), findsOneWidget);
      expect(find.text('· Solo'), findsOneWidget);
      expect(find.text('Checked'), findsOneWidget);

      await tester.tap(find.text('Check the lines'));
      await tester.pumpAndSettle();
      expect(find.text('These are right'), findsNothing);
      expect(find.text('Save'), findsNothing);
      expect(find.text('Her'), findsOneWidget);
    });
  });
}
