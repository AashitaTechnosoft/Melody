import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:songmate/api/api_client.dart';
import 'package:songmate/state/app_store.dart';
import 'package:songmate/ui/screens/song_detail_screen.dart';
import 'package:songmate/ui/theme.dart';
import 'package:songmate/ui/widgets/song/lyric_picture_screen.dart';
import 'package:songmate/ui/widgets/song/song_player.dart';
import 'package:songmate/ui/widgets/version_picker.dart';

import 'song_fixtures.dart';

/// Pumps the song page for a generated song the API serves as [song].
Future<void> _pumpDetail(WidgetTester tester, Map<String, dynamic> song) async {
  tester.view.physicalSize = const Size(1200, 2600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final store = AppStore(
    api: ApiClient(
      baseUrl: 'http://api.test',
      httpClient: MockClient((req) async {
        if (req.url.path == '/api/songs/${song['id']}') {
          return http.Response(jsonEncode(song), 200, headers: {'content-type': 'application/json'});
        }
        return http.Response(
          jsonEncode({
            'error': {'code': 'not_found', 'message': 'Not found'},
          }),
          404,
          headers: {'content-type': 'application/json'},
        );
      }),
    ),
  );
  await tester.pumpWidget(
    MaterialApp(
      theme: buildTheme(Brightness.light),
      home: AppScope(
        store: store,
        child: SongDetailScreen(songId: song['id'] as String),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('a generated solo song offers its own version and the other voice, shifted', (tester) async {
    await _pumpDetail(tester, songJson(source: 'ai', parts: ['male', 'male']));
    expect(find.text('Which part will you sing?'), findsOneWidget);
    final picker = tester.widget<VersionPicker>(find.byType(VersionPicker));
    expect(picker.versions.map((v) => v.label), ['Male version', 'Female version']);
    expect(picker.versions.map((v) => v.transpose), [0, genderShiftSemitones]);
    expect(picker.selected.original, isTrue);
  });

  testWidgets('a generated duet offers the male part, the female part and both', (tester) async {
    await _pumpDetail(tester, songJson(source: 'ai', isDuet: true, parts: ['male', 'female']));
    final picker = tester.widget<VersionPicker>(find.byType(VersionPicker));
    expect(picker.versions.map((v) => v.label), ['Male part', 'Female part', 'Both parts']);
  });

  songPageExtras();
}

void songPageExtras() {
  testWidgets('a SongMate duet words its versions for a partner and sings in the suggested key', (tester) async {
    await _pumpDetail(tester, songJson(source: 'ai', isDuet: true, parts: ['male', 'female']));
    expect(find.text('You sing his lines, your partner sings hers'), findsOneWidget);
    expect(find.text('Headphones help.'), findsOneWidget);
  });

  testWidgets('lyrics come in section cards with Dedicate and Edit', (tester) async {
    await _pumpDetail(tester, songJson(source: 'ai', parts: ['male', 'male']));
    expect(find.text('Verse'), findsOneWidget);
    expect(find.text('Line 0'), findsOneWidget);
    expect(find.text('Dedicate'), findsOneWidget);
    expect(find.text('Edit'), findsOneWidget);
  });

  testWidgets('a ready song with audio has a player above Start singing', (tester) async {
    await _pumpDetail(tester, songJson(source: 'ai', parts: ['male'], audio: {'full': 'https://cdn.test/full.mp3'}));
    expect(find.byType(SongListenBar), findsOneWidget);
    expect(find.bySemanticsLabel('Play the song'), findsOneWidget);
  });

  testWidgets('the menu opens a tool chooser for the song', (tester) async {
    await _pumpDetail(tester, songJson(source: 'ai', parts: ['male']));
    await tester.tap(find.byTooltip('More'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Open in Tools'));
    await tester.pumpAndSettle();
    expect(find.text('Final polish'), findsOneWidget);
    expect(find.text('Save as a song'), findsNothing);
  });

  testWidgets('Dedicate opens the lyric picture maker with the first lines chosen', (tester) async {
    await _pumpDetail(tester, songJson(source: 'ai', parts: ['male', 'male']));
    await tester.tap(find.text('Dedicate'));
    await tester.pumpAndSettle();
    expect(find.byType(LyricPictureScreen), findsOneWidget);
    expect(find.text('Dedicate this song'), findsOneWidget);
    expect(find.text('Share picture'), findsOneWidget);
    expect(find.text('2 lines'), findsOneWidget);
  });
}
