import 'package:songmate/core/core.dart';

/// A song as the server sends it, for tests.
Map<String, dynamic> songJson({
  String id = 's1',
  String title = 'Tum Hi Ho',
  bool isDuet = false,
  String status = 'ready',
  String source = 'catalog',
  List<String> parts = const [],
  Map<String, dynamic>? audio,
  Map<String, dynamic>? voices,
}) => {
  'id': id,
  'title': title,
  'thoughts': title,
  'mood': 'romantic',
  'genre': 'bollywood',
  'language': 'hindi',
  'bpm': 94,
  'key': 'A minor',
  'durationMs': 262000,
  'isDuet': isDuet,
  'rhythm': 'auto',
  'light': false,
  'source': source,
  if (source == 'catalog')
    'catalog': {
      'videoId': 'vid1',
      'artist': 'Arijit Singh',
      'originalTitle': 'Tum Hi Ho - Aashiqui 2',
      'thumbnailUrl': 'https://i.ytimg.com/vi/vid1/hqdefault.jpg',
      'voices': ?voices,
    },
  'instruments': <String>[],
  'ownVoice': false,
  'createdAt': '2026-12-01T00:00:00.000Z',
  'coverGradient': ['#FF4F81', '#9B6BFF'],
  'lines': [
    for (var i = 0; i < parts.length; i++)
      {
        'id': 'l$i',
        'section': 'verse',
        'text': 'Line $i',
        'part': parts[i],
        'startMs': i * 4000,
        'endMs': i * 4000 + 3500,
        'notes': <Object>[],
      },
  ],
  'status': status,
  'audio': ?audio,
};

/// A parsed catalog song with one lyric line per entry of [parts].
Song catalogSong({
  bool isDuet = false,
  List<Part> parts = const [],
  Map<String, dynamic>? audio,
  Map<String, dynamic>? voices,
}) => Song.fromJson(songJson(isDuet: isDuet, parts: [for (final p in parts) p.name], audio: audio, voices: voices));
