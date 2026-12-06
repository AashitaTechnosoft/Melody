import 'dart:async';
import 'dart:typed_data';

import 'package:audioplayers/audioplayers.dart' show PlayerState;

import 'wav_player.dart';

/// Plays the studio backing: either one on-device rendered WAV, or the
/// server's stems (instrumental + partner vocal [+ guide vocal]) in sync.
class StemPlayer {
  StemPlayer() {
    // The extra stems hold no audio focus, so when the main track is paused
    // from outside (focus lost to a call or another app) pause them too.
    _mainState = _main.onStateChanged.listen((s) {
      if (s != PlayerState.playing && _extra.isNotEmpty) {
        for (final p in _extra) {
          unawaited(p.pause());
        }
      }
    });
  }

  final WavPlayer _main = WavPlayer();
  final List<WavPlayer> _extra = [];
  late final StreamSubscription<PlayerState> _mainState;

  /// True while the server stems (not the local synth) are loaded.
  bool usingStems = false;

  /// The volume last given to [setVocalVolume] for the loaded stems (null: never set, so 1).
  double? _vocalVolume;

  bool get isLoaded => _main.isLoaded;

  Iterable<WavPlayer> get _all sync* {
    yield _main;
    yield* _extra;
  }

  Future<void> _dropExtra() async {
    final old = [..._extra];
    _extra.clear();
    _vocalVolume = null;
    for (final p in old) {
      await p.stop();
      unawaited(p.dispose());
    }
  }

  /// Loads synthesized WAV bytes (the on-device fallback).
  Future<void> loadBytes(Uint8List wav) async {
    await _dropExtra();
    usingStems = false;
    await _main.load(wav);
  }

  /// Loads every URL (first = instrumental), each at its entry of [volumes]
  /// when given (full otherwise). Returns false if any fails, in which case
  /// nothing is kept loaded from the stems.
  Future<bool> loadUrls(List<String> urls, {List<double>? volumes}) async {
    await _dropExtra();
    if (urls.isEmpty) return false;
    final players = [for (var i = 1; i < urls.length; i++) WavPlayer(takesFocus: false)];
    final results = await Future.wait([
      _main.loadUrl(urls.first),
      for (var i = 1; i < urls.length; i++) players[i - 1].loadUrl(urls[i]),
    ]);
    if (results.every((ok) => ok)) {
      if (volumes != null) {
        await Future.wait([
          for (var i = 0; i < urls.length && i < volumes.length; i++)
            if (volumes[i] != 1) (i == 0 ? _main : players[i - 1]).setVolume(volumes[i]),
        ]);
      }
      _extra.addAll(players);
      usingStems = true;
      return true;
    }
    for (final p in players) {
      unawaited(p.dispose());
    }
    usingStems = false;
    return false;
  }

  Future<void> playFrom(Duration position) => Future.wait([for (final p in _all) p.playFrom(position)]);
  Future<void> seek(Duration position) => Future.wait([for (final p in _all) p.seek(position)]);
  Future<void> pause() => Future.wait([for (final p in _all) p.pause()]);
  Future<void> stop() => Future.wait([for (final p in _all) p.stop()]);

  /// Sets the volume of every loaded stem but the first (the instrumental),
  /// i.e. the vocals. Repeating the current volume does nothing, so callers
  /// may call it every frame. A no-op while the local synth is loaded.
  Future<void> setVocalVolume(double v) async {
    if (v == _vocalVolume) return;
    _vocalVolume = v;
    await Future.wait([for (final p in _extra) p.setVolume(v)]);
  }

  /// Position of the main track (the clock the studio resyncs to).
  Future<Duration?> position() => _main.position();

  Future<void> dispose() async {
    await _mainState.cancel();
    await _dropExtra();
    await _main.dispose();
  }
}
