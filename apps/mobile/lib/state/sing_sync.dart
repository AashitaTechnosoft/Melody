import '../api/kv_store.dart';

/// Timing settings for the Sing screen, kept on this phone: the headphones
/// delay (one for the phone) and how early or late each song's lyrics run.
class SingSync {
  SingSync([KeyValueStore? storage]) : _storage = storage ?? defaultStorage;

  /// Where they are kept; tests swap in a [MemoryKeyValueStore].
  static KeyValueStore defaultStorage = PrefsKeyValueStore();

  static const headphonesKey = 'songmate.headphonesDelayMs';
  static String lyricsOffsetKey(String songId) => 'songmate.lyricsOffsetMs.$songId';

  /// Bluetooth headphones play about this late.
  static const bluetoothMs = 200;
  static const maxHeadphonesMs = 500;
  static const headphonesStepMs = 10;

  /// Lyrics early / late: steps of 50 ms, up to 2 s either way.
  static const offsetStepMs = 50;
  static const maxOffsetMs = 2000;

  final KeyValueStore _storage;

  Future<int> _read(String key, int max) async {
    final v = int.tryParse(await _storage.get(key) ?? '');
    return v == null ? 0 : v.clamp(-max, max);
  }

  Future<int> headphonesDelayMs() async => (await _read(headphonesKey, maxHeadphonesMs)).clamp(0, maxHeadphonesMs);

  Future<void> setHeadphonesDelayMs(int ms) => _storage.set(headphonesKey, ms == 0 ? null : '$ms');

  /// Positive: the lyrics show later than the song's timing says.
  Future<int> lyricsOffsetMs(String songId) => _read(lyricsOffsetKey(songId), maxOffsetMs);

  Future<void> setLyricsOffsetMs(String songId, int ms) =>
      _storage.set(lyricsOffsetKey(songId), ms == 0 ? null : '$ms');
}
