import 'package:flutter_test/flutter_test.dart';
import 'package:songmate/core/core.dart';
import 'package:songmate/ui/widgets/version_picker.dart';

import 'song_fixtures.dart';

VoiceProfile _profile(VoiceType t) => VoiceProfile(
  userId: 'u1',
  lowestMidi: 45,
  highestMidi: 70,
  comfortLowMidi: 48,
  comfortHighMidi: 67,
  voiceType: t,
  stability: 70,
  accuracy: 70,
  consentVerified: true,
  updatedAt: '2026-12-01T00:00:00.000Z',
);

void main() {
  group('singVersionsFor', () {
    test('a duet offers the male part, the female part and both, all in the original key', () {
      final v = singVersionsFor(catalogSong(isDuet: true, parts: [Part.male, Part.female]));
      expect(v.map((x) => x.choice), [SingChoice.male, SingChoice.female, SingChoice.both]);
      expect(v.map((x) => x.transpose), [0, 0, 0]);
    });

    test('"Both parts" means every line, even when no line is marked both', () {
      final song = catalogSong(isDuet: true, parts: [Part.male, Part.female]);
      expect(linesForChoice(song.lines, SingChoice.both), hasLength(song.lines.length));
      expect(linesForChoice(song.lines, SingChoice.male), hasLength(1));
    });

    test('a male solo offers only the male version, in the original key', () {
      final v = singVersionsFor(catalogSong(parts: [Part.male, Part.male, Part.female]));
      expect(v, hasLength(1));
      expect(v.single.label, 'Male version');
      expect(v.single.original, isTrue);
      expect(v.single.voice, Part.male);
      expect(v.single.choice, SingChoice.solo);
      expect(v.single.transpose, 0);
    });

    test('a female solo offers only the female version, in the original key', () {
      final v = singVersionsFor(catalogSong(parts: [Part.female, Part.female, Part.male]));
      expect(v, hasLength(1));
      expect(v.single.label, 'Female version');
      expect(v.single.voice, Part.female);
      expect(v.single.transpose, 0);
    });

    test('a male solo made in SongMate: the original as is, the female version 5 semitones up', () {
      final v = singVersionsFor(Song.fromJson(songJson(source: 'ai', parts: ['male', 'male', 'female'])));
      expect(v, hasLength(2));
      expect(v[0].original, isTrue);
      expect(v[0].voice, Part.male);
      expect(v[0].transpose, 0);
      expect(v[1].voice, Part.female);
      expect(v[1].choice, SingChoice.solo);
      expect(v[1].transpose, genderShiftSemitones);
    });

    test('a female solo made in SongMate: the male version 5 semitones down', () {
      final v = singVersionsFor(Song.fromJson(songJson(source: 'ai', parts: ['female', 'female'])));
      expect(v.map((x) => x.voice), [Part.female, Part.male]);
      expect(v.map((x) => x.transpose), [0, -genderShiftSemitones]);
    });

    test('a solo checked at import as female offers the female version, whatever its lines say', () {
      final song = catalogSong(
        parts: [Part.male, Part.male],
        voices: {'kind': 'female', 'singers': [], 'verified': true},
      );
      expect(singVersionsFor(song).map((x) => x.voice), [Part.female]);
    });
  });

  group('soloSingerOf', () {
    test('goes by the majority of male / female lines', () {
      expect(soloSingerOf(catalogSong(parts: [Part.female, Part.both, Part.both])), Part.female);
      expect(soloSingerOf(catalogSong(parts: [Part.male, Part.female, Part.male])), Part.male);
    });

    test('on a tie, by which vocal track exists', () {
      final femaleOnly = catalogSong(parts: [Part.both], audio: {'instrumental': '/i.mp3', 'femaleVocal': '/f.mp3'});
      expect(soloSingerOf(femaleOnly), Part.female);
      final maleOnly = catalogSong(parts: [Part.both], audio: {'instrumental': '/i.mp3', 'maleVocal': '/m.mp3'});
      expect(soloSingerOf(maleOnly), Part.male);
    });

    test('male when nothing tells', () {
      expect(soloSingerOf(catalogSong()), Part.male);
    });

    test("prefers the import check's male or female over the lines", () {
      Map<String, dynamic> voices(String kind) => {
        'kind': kind,
        'singers': ['Someone'],
        'verified': false,
      };
      expect(soloSingerOf(catalogSong(parts: [Part.male, Part.male], voices: voices('female'))), Part.female);
      expect(soloSingerOf(catalogSong(parts: [Part.female, Part.female], voices: voices('male'))), Part.male);
    });

    test('a duet check falls back to the lines', () {
      final s = catalogSong(
        parts: [Part.female, Part.female, Part.male],
        voices: {'kind': 'duet', 'singers': [], 'verified': false},
      );
      expect(soloSingerOf(s), Part.female);
    });
  });

  group('defaultVersionFor', () {
    test('the original without a voice profile', () {
      final s = catalogSong(parts: [Part.male]);
      expect(defaultVersionFor(s, null).transpose, 0);
      expect(defaultVersionFor(catalogSong(isDuet: true), null).choice, SingChoice.male);
    });

    test("the version for the user's voice type", () {
      final duet = catalogSong(isDuet: true, parts: [Part.male, Part.female]);
      expect(defaultVersionFor(duet, _profile(VoiceType.alto)).choice, SingChoice.female);
      expect(defaultVersionFor(duet, _profile(VoiceType.tenor)).choice, SingChoice.male);
    });

    test("a solo's only version, whatever the user's voice type", () {
      final maleSolo = catalogSong(parts: [Part.male]);
      final mine = defaultVersionFor(maleSolo, _profile(VoiceType.soprano));
      expect(mine.voice, Part.male);
      expect(mine.transpose, 0);
      final femaleSolo = catalogSong(parts: [Part.female]);
      expect(defaultVersionFor(femaleSolo, _profile(VoiceType.tenor)).voice, Part.female);
      expect(defaultVersionFor(femaleSolo, _profile(VoiceType.tenor)).transpose, 0);
    });

    test("a solo made in SongMate: the shifted version for the other voice type", () {
      final maleSolo = Song.fromJson(songJson(source: 'ai', parts: ['male']));
      expect(defaultVersionFor(maleSolo, _profile(VoiceType.soprano)).transpose, genderShiftSemitones);
      expect(defaultVersionFor(maleSolo, _profile(VoiceType.baritone)).transpose, 0);
    });
  });
}
