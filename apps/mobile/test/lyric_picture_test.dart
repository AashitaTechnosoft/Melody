import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:songmate/core/core.dart';
import 'package:songmate/ui/widgets/song/lyric_picture.dart';
import 'package:songmate/ui/widgets/version_picker.dart';

import 'song_fixtures.dart';

LyricPictureSpec _spec(List<List<String>> sections, {PictureShape shape = PictureShape.portrait}) => LyricPictureSpec(
  shape: shape,
  title: 'Tum Hi Ho',
  sections: sections,
  accent: const Color(0xFFE8344A),
  accent2: const Color(0xFF5856D6),
  to: 'Meera',
  from: 'Arjun',
  message: 'Happy birthday',
);

bool _fits(LyricPictureSpec p) {
  final recorder = ui.PictureRecorder();
  final fits = paintLyricPicture(Canvas(recorder), p);
  recorder.endRecording().dispose();
  return fits;
}

void main() {
  test('file names keep Hindi letters and number the pages', () {
    expect(pictureFileName('Tum Hi Ho!'), 'Tum-Hi-Ho-songmate.png');
    expect(pictureFileName('तुम ही हो', page: 2), 'तुम-ही-हो-songmate-2.png');
    expect(pictureFileName('???'), 'lyrics-songmate.png');
  });

  test('sections are numbered when they come back', () {
    final song = Song.fromJson({
      ...songJson(source: 'ai', parts: ['male', 'male', 'male']),
      'lines': [
        for (final (i, s) in ['verse', 'chorus', 'verse'].indexed)
          {'id': 'l$i', 'section': s, 'text': 'Line $i', 'part': 'male', 'startMs': 0, 'endMs': 0, 'notes': <Object>[]},
      ],
    });
    final sections = lyricSections(song);
    expect(sections.map((s) => s.label), ['Verse 1', 'Chorus', 'Verse 2']);
    expect(sections[1].chorus, isTrue);
  });

  test('a short chorus fits; a whole song does not fit a square', () {
    expect(
      _fits(
        _spec([
          ['Tum hi ho', 'Ab tum hi ho'],
        ]),
      ),
      isTrue,
    );
    final long = [
      for (var s = 0; s < 6; s++) [for (var i = 0; i < 8; i++) 'A fairly long line of lyrics number $i'],
    ];
    expect(_fits(_spec(long, shape: PictureShape.square)), isFalse);
  });

  test('ink follows the light setting', () {
    expect(
      pictureIsLight(
        _spec([
          ['x'],
        ]),
      ),
      isFalse,
    );
    final bright = LyricPictureSpec(
      shape: PictureShape.square,
      title: 't',
      sections: const [],
      accent: const Color(0xFFE8344A),
      accent2: const Color(0xFF5856D6),
      light: 100,
    );
    expect(pictureIsLight(bright), isTrue);
  });

  testWidgets('renders a PNG at the full size of the shape', (tester) async {
    final made = await tester.runAsync(
      () => renderLyricPicture(
        _spec([
          ['Tum hi ho'],
        ], shape: PictureShape.story),
      ),
    );
    final png = made!.png;
    expect(png.sublist(1, 4), 'PNG'.codeUnits);
    // Width and height are the big-endian ints at bytes 16–23 of the IHDR chunk.
    final data = ByteData.sublistView(png);
    expect(data.getUint32(16), 1080);
    expect(data.getUint32(20), 1920);
    expect(made.fits, isTrue);
  });

  test('SongMate songs word the versions for a partner', () {
    final duet = singVersionsFor(catalogSong(isDuet: true, parts: [Part.male, Part.female]));
    expect(duet.map(songMateVersionCaption), [
      'You sing his lines, your partner sings hers',
      'You sing her lines, your partner sings his',
      'You sing every line',
    ]);
    final solo = singVersionsFor(Song.fromJson(songJson(source: 'ai', parts: ['male'])));
    expect(solo, hasLength(2));
    expect(songMateVersionCaption(solo.first), 'Original key');
    expect(songMateVersionCaption(solo.last), solo.last.caption);
  });
}
