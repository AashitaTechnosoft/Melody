import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/services.dart';

import '../../audio/mic_pitch.dart';
import '../../audio/synth.dart';
import '../../audio/stem_player.dart';
import '../../audio/take_recorder.dart';
import '../../core/core.dart';
import '../../core/vocal_spans.dart';
import '../../state/app_store.dart';
import '../theme.dart';
import '../widgets/common.dart';
import '../widgets/meters.dart';
import '../widgets/pitch_lane.dart';
import '../widgets/typed_line.dart';
import 'take_review_screen.dart';

enum _Phase { loading, ready, countdown, playing, paused, finishing }

/// Full-screen karaoke studio: synthesized AI partner + backing, live pitch
/// lane from the mic, and real scoring when the take ends.
///
/// Pinned to the dark theme in both app themes (like the web's
/// `data-theme="dark"` stage). Everything below reads `context.colors`.
class SingStudioScreen extends StatelessWidget {
  const SingStudioScreen({
    super.key,
    required this.songId,
    required this.choice,
    this.loopLineId,
    this.tempo = 1.0,
    this.transpose,
  });

  final String songId;
  final SingChoice choice;

  /// When set, the studio starts on this line and loops it.
  final String? loopLineId;
  final double tempo;

  /// Initial transpose; null = suggest from the voice profile.
  final int? transpose;

  @override
  Widget build(BuildContext context) => ForceDarkTheme(child: _Studio(this));
}

/// The studio itself, built inside [ForceDarkTheme] so that every `context`
/// it uses (including in helper methods) resolves to the dark palette.
class _Studio extends StatefulWidget {
  const _Studio(this.args);

  final SingStudioScreen args;

  @override
  State<_Studio> createState() => _SingStudioScreenState();
}

class _SingStudioScreenState extends State<_Studio> with SingleTickerProviderStateMixin, WidgetsBindingObserver {
  /// Lead-in before a looped line, in song ms.
  static const _loopLeadMs = 1600;

  /// Mic readings arrive ~70 ms after the sound (window + median smoothing).
  static const _micLatencyMs = 70;

  /// Speed of the one-tap Slow button: the slowest the player goes.
  static const _slowTempo = 0.75;

  /// Vocal stem volumes for one part of a song from search: the other
  /// singer's lines at full volume, your own as a quiet guide (the same
  /// guide-to-partner balance as the web player's 0.25 / 0.9).
  static const _vocalFull = 1.0;
  static const _vocalGuide = 0.28;

  /// Half the web player's 40 ms volume ramp, in audio ms: the vocal volume
  /// switches this far either side of a span, where the ramp is halfway.
  static const _vocalSwitchLeadMs = 20.0;

  Song? _song;
  late int _transpose;
  late double _tempo;

  /// The speed to go back to when Slow is tapped off.
  double _beforeSlow = 1;
  bool _guide = false;
  String? _loopLineId;
  bool _showHeadphonesHint = true;

  _Phase _phase = _Phase.loading;
  int? _countdown;
  Timer? _countdownTimer;
  bool _rendering = false;

  /// Fetching the generated stems at the current key / speed (the synth plays meanwhile).
  bool _stemsPending = false;
  Timer? _rerenderDebounce;
  int _renderGen = 0;

  /// A key / speed change paused the song and it should go on by itself.
  bool _resumeAfterChange = false;
  int _changeGen = 0;

  // Song clock: songMs = base + stopwatch * tempo.
  late final Ticker _ticker;
  final _sw = Stopwatch();
  double _baseMs = 0;
  final _now = ValueNotifier<double>(0);
  int _lastResync = 0;
  int _ignoreResyncUntil = 0;
  int _activeIndex = -1;

  // Words: one list of timings per line, and the laid-out words of the lane.
  List<List<WordTiming>> _words = const [];
  LaneWords? _laneWords;

  // Audio.
  var _player = StemPlayer();

  /// When you sing one part of a song from search: the stretches of song
  /// time where the vocal stems play at the guide level (see [ownVocalSpans]).
  /// Null for every other song and choice.
  List<VocalSpan>? _vocalSpans;
  final _mic = MicPitchStream();
  late final _recorder = TakeRecorder(sampleRate: _mic.sampleRate);
  StreamSubscription<PitchReading>? _micSub;
  MicStartResult? _micState;
  final _live = ValueNotifier<PitchReading?>(null);

  // Take data.
  final List<PitchSample> _samples = [];
  List<PitchSample>? _prevLoopPass;
  final List<TracePoint> _trace = [];
  final _singWatch = Stopwatch();

  // Lyrics auto-scroll.
  final _scroll = ScrollController();
  final Map<String, GlobalKey> _lineKeys = {};

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _ticker = createTicker(_onTick);
    _tempo = widget.args.tempo.clamp(0.75, 1.25).toDouble();
    _loopLineId = widget.args.loopLineId;
    WidgetsBinding.instance.addPostFrameCallback((_) => _boot());
  }

  Future<void> _boot() async {
    final store = AppScope.read(context);
    var song = store.songById(widget.args.songId);
    if (song == null) {
      try {
        song = await store.refreshSong(widget.args.songId);
      } on ApiException {
        song = null;
      }
      if (!mounted) return;
    }
    if (song == null) {
      setState(() => _phase = _Phase.ready);
      return;
    }
    _song = song;
    _transpose = (widget.args.transpose ?? suggestedTranspose(song, store.effectiveProfile, widget.args.choice)).clamp(
      -6,
      6,
    );
    for (final l in song.lines) {
      _lineKeys[l.id] = GlobalKey();
    }
    _words = [for (final l in song.lines) wordTimings(l)];
    final choice = widget.args.choice;
    _vocalSpans = song.source == SongSource.catalog && (choice == SingChoice.male || choice == SingChoice.female)
        ? ownVocalSpans(song.lines, choice)
        : null;
    final loop = _loopLine;
    if (loop != null) _setClock(_loopStart(loop).toDouble());
    // Show the first line to sing before the music starts.
    _activeIndex = _indexAt(_now.value);
    setState(() {});
    WidgetsBinding.instance.addPostFrameCallback((_) => _scrollToActive());

    final micFuture = _startMic();
    await _renderBacking();
    await micFuture;
    if (!mounted) return;
    _startCountdown();
  }

  Future<void> _startMic() async {
    final r = await _mic.start();
    if (!mounted) return;
    setState(() => _micState = r);
    if (r == MicStartResult.ok) {
      _micSub = _mic.readings.listen(_onReading);
      _recorder.attach(_mic.pcm);
    }
  }

  bool get _isOriginal => _transpose == 0 && (_tempo - 1).abs() < 0.001;

  /// The stems to play from [a] (instrumental + AI partner vocal, plus your
  /// own part as a guide), or null when [a] lacks one of them.
  List<String>? _stemUrls(SongAudio? a) {
    final inst = a?.instrumental;
    if (a == null || inst == null) return null;
    final api = AppScope.read(context).api;
    if (_vocalSpans != null) {
      // One part of a song from search: newer imports keep one whole vocal
      // with both singers on it, older ones split it by part. Every vocal
      // plays, turned down to the guide level line by line ([_syncVocals]).
      final vocals = [a.maleVocal, a.femaleVocal].whereType<String>().toSet();
      if (vocals.isEmpty) return null;
      return [inst, ...vocals].map(api.resolveMediaUrl).toList();
    }
    final partner = switch (widget.args.choice) {
      SingChoice.male => [a.femaleVocal],
      SingChoice.female => [a.maleVocal],
      SingChoice.both || SingChoice.solo => const <String?>[],
    };
    // Solo songs carry their one vocal in maleVocal only, so "both"/"solo"
    // guides use whichever vocals exist (at least one).
    final all = [a.maleVocal, a.femaleVocal].whereType<String>().toSet().toList();
    final own = !_guide
        ? const <String?>[]
        : switch (widget.args.choice) {
            SingChoice.male => [a.maleVocal],
            SingChoice.female => [a.femaleVocal],
            SingChoice.both || SingChoice.solo => all.isEmpty ? const <String?>[null] : all,
          };
    if (partner.contains(null) || own.contains(null)) return null;
    return [inst, ...partner.cast<String>(), ...own.cast<String>()].map(api.resolveMediaUrl).toList();
  }

  /// Loads the backing. At the original key and speed that is the generated
  /// stems; otherwise the on-device synth (pad + click + partner tones,
  /// rendered off the UI thread) plays straight away while the server renders
  /// the stems at the new key / speed, and they take over when ready.
  Future<void> _renderBacking() async {
    final song = _song;
    if (song == null) return;
    final gen = ++_renderGen;
    setState(() {
      _rendering = true;
      _stemsPending = false;
    });
    final hasStems = song.audio?.instrumental != null;
    if (hasStems && _isOriginal) {
      final urls = _stemUrls(song.audio);
      if (urls != null) {
        final ok = await _player.loadUrls(urls);
        if (!mounted || gen != _renderGen) return;
        if (ok) {
          setState(() {
            _rendering = false;
            if (_phase == _Phase.loading) _phase = _Phase.ready;
          });
          return;
        }
      }
    }
    final spec = BackingSpec(
      lines: song.lines,
      choice: widget.args.choice,
      transpose: _transpose,
      tempo: _tempo,
      guide: _guide,
      bpm: song.bpm,
      durationMs: song.durationMs,
      key: song.key,
    );
    Uint8List? wav;
    try {
      wav = await compute(renderBackingWav, spec);
    } catch (e) {
      debugPrint('backing render failed: $e');
    }
    if (!mounted || gen != _renderGen) return;
    if (wav != null) await _player.loadBytes(wav);
    if (!mounted || gen != _renderGen) return;
    setState(() {
      _rendering = false;
      if (_phase == _Phase.loading) _phase = _Phase.ready;
    });
    if (hasStems && !_isOriginal) unawaited(_swapInStemVariant(song, gen));
  }

  /// Fetches the stems at the current key / speed and swaps them in for the
  /// synth where the song is now. Any settings change (new [_renderGen])
  /// cancels it; failures leave the synth playing.
  Future<void> _swapInStemVariant(Song song, int gen) async {
    setState(() => _stemsPending = true);
    List<String>? urls;
    try {
      final audio = await AppScope.read(context).api.audioVariant(song.id, transpose: _transpose, tempo: _tempo);
      if (!mounted || gen != _renderGen) return;
      urls = _stemUrls(audio);
    } catch (e) {
      debugPrint('stem variant failed: $e');
    }
    if (!mounted || gen != _renderGen) return;
    final next = StemPlayer();
    final ok = urls != null && await next.loadUrls(urls);
    if (!ok || !mounted || gen != _renderGen) {
      unawaited(next.dispose());
      if (mounted && gen == _renderGen) setState(() => _stemsPending = false);
      return;
    }
    // Stretched stems share the synth's timeline (audio ms = song ms / tempo),
    // so the same position maps straight across.
    final old = _player;
    _player = next;
    _syncVocals(_phase == _Phase.playing ? _songMs : _now.value);
    if (_phase == _Phase.playing) {
      _ignoreResyncUntil = DateTime.now().millisecondsSinceEpoch + 900;
      await next.playFrom(_audioPos(_songMs));
    } else {
      await next.seek(_audioPos(_now.value));
    }
    await old.stop();
    unawaited(old.dispose());
    if (mounted) setState(() => _stemsPending = false);
  }

  // ---------------------------------------------------------------- clock

  double get _songMs => _baseMs + _sw.elapsedMicroseconds / 1000 * _tempo;

  void _setClock(double ms) {
    _baseMs = ms;
    _sw.reset();
    _now.value = ms;
  }

  Duration _audioPos(double songMs) => Duration(milliseconds: math.max(0, songMs / _tempo).round());

  /// Sets the vocal stems' volume for song time [songMs] when [_vocalSpans]
  /// apply: the guide level (silent with the guide off) inside your spans,
  /// full outside. Called every frame; the player only acts when it changes.
  void _syncVocals(double songMs) {
    final spans = _vocalSpans;
    if (spans == null || !_player.usingStems) return;
    // The lead is in audio time, so it covers more song time when faster.
    final lead = _vocalSwitchLeadMs * _tempo;
    final inside = spans.any((s) => songMs >= s.startMs - lead && songMs < s.endMs + lead);
    unawaited(_player.setVocalVolume(inside ? (_guide ? _vocalGuide : 0) : _vocalFull));
  }

  void _onTick(Duration _) {
    final song = _song;
    if (song == null || _phase != _Phase.playing) return;
    var t = _songMs;

    final loop = _loopLine;
    if (loop != null && t >= loop.endMs + 400) {
      // Keep the latest full pass for scoring, start a fresh one.
      _prevLoopPass = [..._samples];
      _samples.clear();
      _trace.clear();
      t = _loopStart(loop).toDouble();
      _seekTo(t);
    } else if (loop == null && t >= song.durationMs) {
      _now.value = song.durationMs.toDouble();
      _finish(auto: true);
      return;
    }
    _now.value = t;

    _syncVocals(t);
    _syncActive(t);
    _maybeResync(t);
  }

  void _syncActive(double t) {
    final idx = _indexAt(t);
    if (idx == _activeIndex) return;
    setState(() => _activeIndex = idx);
    WidgetsBinding.instance.addPostFrameCallback((_) => _scrollToActive());
  }

  /// Nudges the song clock towards the real audio position (start latency).
  void _maybeResync(double t) {
    final wall = DateTime.now().millisecondsSinceEpoch;
    if (!_player.isLoaded || wall < _ignoreResyncUntil || wall - _lastResync < 500) return;
    _lastResync = wall;
    _player.position().then((pos) {
      if (pos == null || !mounted || _phase != _Phase.playing) return;
      if (DateTime.now().millisecondsSinceEpoch < _ignoreResyncUntil) return;
      final audioSongMs = pos.inMilliseconds * _tempo;
      if (audioSongMs <= 0) return;
      final drift = audioSongMs - _songMs;
      if (drift.abs() > 90 && drift.abs() < 1500) _setClock(_songMs + drift * 0.8);
    });
  }

  void _seekTo(double songMs) {
    _setClock(songMs);
    _ignoreResyncUntil = DateTime.now().millisecondsSinceEpoch + 700;
    _player.seek(_audioPos(songMs));
  }

  static bool _isTimed(LyricLine l) => l.endMs > l.startMs;

  /// The line being sung, or the one to get ready for: moves on as soon as a
  /// line is over, so there is time to read the next one before it starts.
  int _indexAt(double t) {
    final lines = _song?.lines ?? const <LyricLine>[];
    var last = -1;
    for (var i = 0; i < lines.length; i++) {
      if (!_isTimed(lines[i])) continue;
      last = i;
      final next = lines.skip(i + 1).where(_isTimed).firstOrNull;
      if (next == null) break;
      if (t < math.min(lines[i].endMs + 150, next.startMs - 250)) return i;
    }
    return last;
  }

  void _scrollToActive() {
    final song = _song;
    if (!mounted || song == null || _activeIndex < 0) return;
    final ctx = _lineKeys[song.lines[_activeIndex].id]?.currentContext;
    if (ctx == null) return;
    Scrollable.ensureVisible(
      ctx,
      alignment: 0.06, // near the top, so the next lines are in view before they are sung
      duration: const Duration(milliseconds: 450),
      curve: Curves.easeOutCubic,
    );
  }

  // ---------------------------------------------------------------- loop

  LyricLine? get _loopLine {
    final id = _loopLineId;
    if (id == null || _song == null) return null;
    for (final l in _song!.lines) {
      if (l.id == id) return l;
    }
    return null;
  }

  int _loopStart(LyricLine l) => math.max(0, l.startMs - _loopLeadMs);

  void _toggleLoop() {
    HapticFeedback.selectionClick();
    final song = _song;
    if (song == null) return;
    if (_loopLineId != null) {
      setState(() => _loopLineId = null);
      _recorder.capturing = _phase == _Phase.playing;
      return;
    }
    _recorder.capturing = false;
    // Loop the current (or next) line, preferring one of the user's lines.
    final t = _now.value;
    LyricLine? pick;
    for (final l in song.lines) {
      if (t < l.endMs && isUserLine(l.part, widget.args.choice)) {
        pick = l;
        break;
      }
    }
    pick ??= _activeIndex >= 0 ? song.lines[_activeIndex] : song.lines.first;
    setState(() {
      _loopLineId = pick!.id;
      _samples.clear();
      _prevLoopPass = null;
      _trace.clear();
    });
    if (t < _loopStart(pick) || t > pick.endMs) {
      _seekTo(_loopStart(pick).toDouble());
      _syncActive(_now.value);
    }
  }

  // ---------------------------------------------------------------- transport

  void _startCountdown() {
    if (_song == null) return;
    _resumeAfterChange = false;
    _countdownTimer?.cancel();
    setState(() {
      _phase = _Phase.countdown;
      _countdown = 3;
    });
    HapticFeedback.mediumImpact();
    _countdownTimer = Timer.periodic(const Duration(milliseconds: 800), (t) {
      if (!mounted) {
        t.cancel();
        return;
      }
      final next = (_countdown ?? 1) - 1;
      if (next <= 0) {
        t.cancel();
        setState(() => _countdown = null);
        _play();
      } else {
        HapticFeedback.mediumImpact();
        setState(() => _countdown = next);
      }
    });
  }

  /// Cancels a running countdown; returns true if one was running.
  bool _haltCountdown() {
    if (_phase != _Phase.countdown) return false;
    _countdownTimer?.cancel();
    setState(() {
      _countdown = null;
      _phase = _Phase.paused;
    });
    return true;
  }

  Future<void> _play() async {
    if (_song == null) return;
    HapticFeedback.lightImpact();
    setState(() => _phase = _Phase.playing);
    // Loop passes become local-only takes, so they are not recorded.
    _recorder.capturing = _loopLineId == null;
    _ignoreResyncUntil = DateTime.now().millisecondsSinceEpoch + 900;
    _sw.start();
    _singWatch.start();
    if (!_ticker.isActive) _ticker.start();
    _syncVocals(_songMs);
    await _player.playFrom(_audioPos(_songMs));
  }

  Future<void> _pause() async {
    if (_phase != _Phase.playing) return;
    HapticFeedback.lightImpact();
    _baseMs = _songMs;
    _sw
      ..stop()
      ..reset();
    _singWatch.stop();
    _ticker.stop();
    _recorder.capturing = false;
    setState(() => _phase = _Phase.paused);
    await _player.pause();
  }

  void _togglePlay() {
    switch (_phase) {
      case _Phase.playing:
        _pause();
      case _Phase.paused:
      case _Phase.ready:
        _startCountdown();
      case _Phase.loading:
      case _Phase.countdown:
      case _Phase.finishing:
        break;
    }
  }

  Future<void> _restart() async {
    HapticFeedback.mediumImpact();
    await _pause();
    _countdownTimer?.cancel();
    final loop = _loopLine;
    _samples.clear();
    _prevLoopPass = null;
    _trace.clear();
    _recorder.clear();
    _singWatch.reset();
    _setClock(loop == null ? 0 : _loopStart(loop).toDouble());
    await _player.seek(_audioPos(_now.value));
    if (!mounted) return;
    _syncActive(_now.value);
    _startCountdown();
  }

  /// Applies key / tempo / guide changes by re-rendering the backing.
  void _changeSettings(VoidCallback change) {
    HapticFeedback.selectionClick();
    // A second change before the first is ready must not forget to go on.
    if (_phase == _Phase.playing || _haltCountdown()) _resumeAfterChange = true;
    if (_phase == _Phase.playing) _pause();
    final gen = ++_changeGen;
    setState(change);
    _rerenderDebounce?.cancel();
    _rerenderDebounce = Timer(const Duration(milliseconds: 350), () async {
      await _renderBacking();
      if (!mounted || gen != _changeGen) return;
      if (_resumeAfterChange && _phase == _Phase.paused) _startCountdown();
    });
  }

  void _setTempo(double v) {
    final t = _now.value;
    _changeSettings(() {
      _tempo = v;
      _setClock(t); // clock is in song time; only the rate changes
    });
  }

  bool get _slow => _tempo < _slowTempo + 0.001;

  void _toggleSlow() {
    if (!_slow) _beforeSlow = _tempo;
    _setTempo(_slow ? _beforeSlow : _slowTempo);
  }

  // ---------------------------------------------------------------- mic

  void _onReading(PitchReading r) {
    _live.value = r;
    if (_phase != _Phase.playing) return;
    final t = (_songMs - _micLatencyMs * _tempo).round();
    if (t < 0) return;
    _samples.add(PitchSample(tMs: t, hz: r.hz));
    _trace.add(TracePoint(t, r.midi));
    if (_trace.length > 400) _trace.removeRange(0, _trace.length - 300);
  }

  // ---------------------------------------------------------------- finish

  /// Ends the take. [auto] = the song reached its end on its own.
  Future<void> _finish({bool auto = false}) async {
    if (_phase == _Phase.finishing) return;
    final song = _song;
    if (song == null) return;
    _sw.stop();
    _singWatch.stop();
    _ticker.stop();
    _countdownTimer?.cancel();
    _recorder.capturing = false;
    setState(() => _phase = _Phase.finishing);
    await _player.stop();
    await _mic.stop();
    if (!mounted) return;

    // In loop mode score the looped line from the latest complete pass.
    final loop = _loopLine;
    var lines = song.lines;
    var samples = _samples;
    if (loop != null) {
      lines = [loop];
      final passDone = _now.value >= loop.endMs;
      if (!passDone && _prevLoopPass != null) samples = _prevLoopPass!;
    }
    final voiced = samples.where((s) => s.hz != null).length;
    if (voiced < 8) {
      final keep = await showDialog<bool>(
        context: context,
        builder: (ctx) => ForceDarkTheme(
          child: AlertDialog(
            title: const Text('No singing detected'),
            content: Text(
              _micState == MicStartResult.ok
                  ? "We couldn't hear you in this take. Save it anyway, or discard it?"
                  : 'The microphone is off, so this take cannot be scored.',
            ),
            actions: [
              TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Discard')),
              if (_micState == MicStartResult.ok)
                TextButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Save anyway')),
            ],
          ),
        ),
      );
      if (!mounted) return;
      if (keep != true) {
        if (!auto) {
          // Manual stop: let them keep going from where they were.
          setState(() => _phase = _Phase.paused);
          await _mic.start();
          return;
        }
        Navigator.of(context).pop();
        return;
      }
    }

    final store = AppScope.read(context);
    final durationMs = math.max(1000, _singWatch.elapsedMilliseconds);
    Take take;
    if (loop != null) {
      // Loop practice covers one line, but POST /api/takes scores every line
      // of the part, so a loop pass is scored on device and kept locally.
      take = Take(
        id: 'local_take_${DateTime.now().millisecondsSinceEpoch}',
        songId: song.id,
        choice: widget.args.choice,
        createdAt: isoNow(),
        durationMs: durationMs,
        score: scoreTake(lines, samples, widget.args.choice, _transpose),
      );
      store.addLocalTake(take);
      _recorder.clear(); // local-only take: nothing to upload it to
    } else {
      // The server scores the pitch samples against the song and learns
      // from them (voice profile, streak, progress).
      while (true) {
        try {
          take = await store.submitTake(
            songId: song.id,
            choice: widget.args.choice,
            transpose: _transpose,
            samples: samples,
            durationMs: durationMs,
          );
          break;
        } on ApiException catch (e) {
          if (!mounted) return;
          final retry = await showDialog<bool>(
            context: context,
            builder: (ctx) => ForceDarkTheme(
              child: AlertDialog(
                title: const Text("Couldn't save your take"),
                content: Text(e.userMessage),
                actions: [
                  TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Discard')),
                  TextButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Try again')),
                ],
              ),
            ),
          );
          if (!mounted) return;
          if (retry != true) {
            Navigator.of(context).pop();
            return;
          }
        }
      }
      // Then the recording: kept on this device for playback right away and
      // uploaded in the background (PUT /api/takes/:id/audio). A failed
      // upload never loses the take; the review screen notes it quietly.
      final wav = await _recorder.encode();
      if (wav != null) unawaited(store.attachRecording(take.id, wav, mimeType: TakeRecorder.contentType));
    }
    if (!mounted) return;
    HapticFeedback.heavyImpact();
    replacePage(context, TakeReviewScreen(takeId: take.id));
  }

  Future<void> _confirmClose() async {
    if (_samples.where((s) => s.hz != null).length < 20) {
      Navigator.of(context).pop();
      return;
    }
    _haltCountdown();
    await _pause();
    if (!mounted) return;
    final r = await showDialog<String>(
      context: context,
      builder: (ctx) => ForceDarkTheme(
        child: AlertDialog(
          title: const Text('Leave the studio?'),
          content: const Text('You can score what you have sung so far, or leave without saving.'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, 'leave'), child: const Text('Leave')),
            TextButton(onPressed: () => Navigator.pop(ctx, 'score'), child: const Text('Score take')),
          ],
        ),
      ),
    );
    if (!mounted) return;
    if (r == 'leave') Navigator.of(context).pop();
    if (r == 'score') await _finish();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed && _phase == _Phase.playing) _pause();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _renderGen++;
    _countdownTimer?.cancel();
    _rerenderDebounce?.cancel();
    _ticker.dispose();
    _micSub?.cancel();
    _recorder.dispose();
    _mic.dispose();
    _laneWords?.dispose();
    _player.dispose();
    _now.dispose();
    _live.dispose();
    _scroll.dispose();
    super.dispose();
  }

  // ---------------------------------------------------------------- UI
  //
  // Everything here is built under ForceDarkTheme, so `context.colors` is
  // always the dark palette. Never use the app-wide colour globals here.

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final song = _song;
    if (song == null) {
      return Scaffold(
        backgroundColor: c.bg,
        body: _phase == _Phase.loading
            ? const Center(child: CircularProgressIndicator(strokeWidth: 2))
            : EmptyState(
                icon: Icons.music_off_rounded,
                title: 'Song not found',
                message: 'This song may have been deleted.',
                action: GhostButton(label: 'Back', expand: false, onPressed: () => Navigator.pop(context)),
              ),
      );
    }
    final choiceCol = choiceColor(widget.args.choice, c);
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _confirmClose();
      },
      child: Scaffold(
        backgroundColor: c.bg,
        body: SafeArea(
          bottom: false,
          child: Stack(
            children: [
              Column(
                children: [
                  _topBar(song, choiceCol),
                  _progress(song),
                  if (_showHeadphonesHint) _headphonesHint(),
                  if (_micState != null && _micState != MicStartResult.ok) _micBanner(),
                  Padding(padding: const EdgeInsets.fromLTRB(16, 12, 16, 0), child: _lane(song)),
                  Expanded(
                    child: Padding(padding: const EdgeInsets.fromLTRB(16, 12, 16, 12), child: _lyrics(song)),
                  ),
                  _controls(song),
                ],
              ),
              if (_countdown != null) _countdownOverlay(),
              if (_phase == _Phase.loading || _phase == _Phase.finishing) _busyOverlay(),
            ],
          ),
        ),
      ),
    );
  }

  Widget _topBar(Song song, Color choiceCol) {
    final c = context.colors;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
      child: Row(
        children: [
          Tooltip(
            message: 'Close',
            child: Semantics(
              button: true,
              label: 'Close',
              excludeSemantics: true,
              child: Pressable(
                onTap: _confirmClose,
                child: Container(
                  width: 40,
                  height: 40,
                  decoration: BoxDecoration(color: c.card, borderRadius: BorderRadius.circular(AppRadius.md)),
                  child: Icon(Icons.keyboard_arrow_down_rounded, size: 24, color: c.textMuted),
                ),
              ),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(song.title, maxLines: 1, overflow: TextOverflow.ellipsis, style: context.text.titleLarge),
                const SizedBox(height: 2),
                Row(
                  children: [
                    Container(
                      width: 6,
                      height: 6,
                      decoration: BoxDecoration(color: choiceCol, shape: BoxShape.circle),
                    ),
                    const SizedBox(width: 6),
                    Flexible(
                      child: Text(
                        widget.args.choice == SingChoice.solo
                            ? 'Solo'
                            : 'You sing the ${choiceLabel[widget.args.choice]!.toLowerCase()}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: context.text.bodySmall?.copyWith(color: c.textMuted),
                      ),
                    ),
                    if (_loopLineId != null) ...[
                      Text(' · ', style: context.text.bodySmall?.copyWith(color: c.textFaint)),
                      Text('Looping', style: context.text.bodySmall?.copyWith(color: c.accent)),
                    ],
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          ValueListenableBuilder<double>(
            valueListenable: _now,
            builder: (context, t, _) => Text(
              '${formatMs(t.round().clamp(0, song.durationMs))} / ${formatMs(song.durationMs)}',
              style: monoStyle(fontSize: 12, color: c.textMuted),
            ),
          ),
        ],
      ),
    );
  }

  Widget _progress(Song song) {
    final c = context.colors;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16),
      child: ValueListenableBuilder<double>(
        valueListenable: _now,
        builder: (context, t, _) {
          final f = (t / math.max(1, song.durationMs)).clamp(0.0, 1.0);
          final loop = _loopLine;
          return SizedBox(
            height: 4,
            child: LayoutBuilder(
              builder: (context, box) => Stack(
                children: [
                  Container(
                    decoration: BoxDecoration(color: c.border, borderRadius: BorderRadius.circular(AppRadius.xs)),
                  ),
                  if (loop != null)
                    Positioned(
                      left: box.maxWidth * _loopStart(loop) / song.durationMs,
                      width: box.maxWidth * (loop.endMs + 400 - _loopStart(loop)) / song.durationMs,
                      top: 0,
                      bottom: 0,
                      child: Container(
                        decoration: BoxDecoration(
                          color: c.tint(c.accent2, 45),
                          borderRadius: BorderRadius.circular(AppRadius.xs),
                        ),
                      ),
                    ),
                  FractionallySizedBox(
                    widthFactor: f,
                    child: Container(
                      decoration: BoxDecoration(color: c.accent, borderRadius: BorderRadius.circular(AppRadius.xs)),
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  Widget _headphonesHint() {
    final c = context.colors;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
      child: Container(
        padding: const EdgeInsets.fromLTRB(14, 6, 4, 6),
        decoration: BoxDecoration(color: c.card, borderRadius: BorderRadius.circular(AppRadius.md)),
        child: Row(
          children: [
            Icon(Icons.headphones_outlined, size: 18, color: c.textMuted),
            const SizedBox(width: 10),
            Expanded(
              child: Text.rich(
                TextSpan(
                  children: [
                    TextSpan(
                      text: 'Wear headphones',
                      style: TextStyle(color: c.text, fontWeight: FontWeight.w600),
                    ),
                    TextSpan(
                      text: ' so the mic only hears you, not your AI partner.',
                      style: TextStyle(color: c.textMuted),
                    ),
                  ],
                ),
                style: context.text.bodySmall,
              ),
            ),
            IconButton(
              visualDensity: VisualDensity.compact,
              tooltip: 'Dismiss',
              onPressed: () => setState(() => _showHeadphonesHint = false),
              icon: Icon(Icons.close_rounded, size: 18, color: c.textFaint),
            ),
          ],
        ),
      ),
    );
  }

  Widget _micBanner() {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
      child: Notice(
        tone: NoticeTone.warn,
        child: Row(
          children: [
            Expanded(
              child: Text(
                _micState == MicStartResult.denied
                    ? 'Mic access is off. You can sing along, but we can’t score it.'
                    : 'Mic unavailable on this device. Sing-along only.',
                style: context.text.bodySmall?.copyWith(color: context.colors.text),
              ),
            ),
            if (_micState == MicStartResult.denied)
              TextButton(
                onPressed: MicPitchStream.openSettings,
                style: TextButton.styleFrom(
                  foregroundColor: context.colors.accent,
                  minimumSize: const Size(0, 32),
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                ),
                child: const Text('Settings'),
              ),
          ],
        ),
      ),
    );
  }

  Widget _lane(Song song) {
    final c = context.colors;
    final notes = <LaneNote>[];
    final mineMidis = <int>[];
    for (final l in song.lines) {
      final mine = isUserLine(l.part, widget.args.choice);
      for (final n in l.notes) {
        final m = n.midi + _transpose;
        if (mine) mineMidis.add(m);
        notes.add(LaneNote(startMs: n.startMs, endMs: n.endMs, midi: m, mine: mine, color: c.part(l.part)));
      }
    }
    var low = 55, high = 72;
    if (mineMidis.isNotEmpty) {
      final r = rangeOf(mineMidis);
      low = r.low - 3;
      high = r.high + 3;
      while (high - low < 14) {
        low--;
        high++;
      }
    }
    final words = _laneWords ??= LaneWords(
      [
        for (final (i, l) in song.lines.indexed)
          for (final (j, w) in _words[i].indexed)
            LaneWord(word: w, mine: isUserLine(l.part, widget.args.choice), first: j == 0, color: c.part(l.part)),
      ],
      style: (context.text.labelLarge ?? const TextStyle()).copyWith(fontSize: 15, fontWeight: FontWeight.w600, height: 1),
      palette: c,
    );
    Widget legend(Color color, String label) => Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 6,
          height: 6,
          decoration: BoxDecoration(color: color, shape: BoxShape.circle),
        ),
        const SizedBox(width: 4),
        Text(label, style: TextStyle(fontSize: 10.5, color: c.textMuted)),
      ],
    );
    return SizedBox(
      height: 208,
      child: Stack(
        children: [
          Positioned.fill(
            child: RepaintBoundary(
              child: ValueListenableBuilder<double>(
                valueListenable: _now,
                builder: (context, t, _) => CustomPaint(
                  painter: PitchLanePainter(
                    notes: notes,
                    trace: _trace,
                    nowMs: t,
                    lowMidi: low,
                    highMidi: high,
                    words: words,
                    transpose: _transpose,
                    palette: c,
                  ),
                ),
              ),
            ),
          ),
          // Hairline frame over the painted card.
          Positioned.fill(
            child: IgnorePointer(
              child: DecoratedBox(
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(AppRadius.lg),
                  border: Border.all(color: c.border),
                ),
              ),
            ),
          ),
          Positioned(
            right: 10,
            top: 10,
            child: ValueListenableBuilder<PitchReading?>(
              valueListenable: _live,
              builder: (context, r, _) => _liveNote(song, r),
            ),
          ),
          Positioned(
            right: 12,
            bottom: 8,
            child: IgnorePointer(
              child: Row(
                children: [
                  legend(c.success, 'on pitch'),
                  const SizedBox(width: 10),
                  legend(c.warning, 'close'),
                  const SizedBox(width: 10),
                  legend(c.danger, 'off'),
                ],
              ),
            ),
          ),
          // In the empty strip above the notes; leaves room for the live pitch on the right.
          Positioned(
            left: 4,
            right: 148,
            top: 0,
            child: Row(
              children: [
                _SlowButton(on: _slow, onTap: _phase == _Phase.loading || _phase == _Phase.finishing ? null : _toggleSlow),
                if ((_rendering || _stemsPending) && _phase != _Phase.loading) Flexible(child: _loadingPill()),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _loadingPill() {
    final c = context.colors;
    return Semantics(
      label: _rendering ? 'Re-tuning the band' : 'Loading the real band',
      excludeSemantics: true,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
        decoration: BoxDecoration(
          color: c.bg.withValues(alpha: 0.9),
          borderRadius: BorderRadius.circular(AppRadius.full),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            const SizedBox(width: 12, height: 12, child: CircularProgressIndicator(strokeWidth: 1.5)),
            const SizedBox(width: 6),
            Flexible(
              child: Text(
                'Loading…',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: context.text.labelSmall?.copyWith(color: c.textMuted),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _liveNote(Song song, PitchReading? r) {
    final c = context.colors;
    final hz = r?.hz;
    final fresh = r != null && DateTime.now().difference(r.at).inMilliseconds < 300;
    if (hz == null || !fresh) {
      return _notePill('—', null, c.textFaint);
    }
    // Compare with the user's current target note, if any.
    final t = _now.value;
    int? target;
    for (final l in song.lines) {
      if (!isUserLine(l.part, widget.args.choice) || t < l.startMs || t >= l.endMs) continue;
      for (final n in l.notes) {
        if (t >= n.startMs && t < n.endMs) target = n.midi + _transpose;
      }
    }
    if (target == null) return _notePill(hzToName(hz), null, c.text);
    final cents = foldOctave(centsOff(hz, target));
    return _notePill(hzToName(hz), cents, centsColor(cents, c));
  }

  Widget _notePill(String name, int? cents, Color color) {
    final c = context.colors;
    final micOn = _micState == MicStartResult.ok;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(
        color: c.bg.withValues(alpha: 0.9),
        borderRadius: BorderRadius.circular(AppRadius.sm),
        border: Border.all(color: c.border),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(
            micOn ? Icons.mic_none_rounded : Icons.mic_off_outlined,
            size: 14,
            color: micOn ? c.success : c.textFaint,
          ),
          const SizedBox(width: 6),
          Text(
            name,
            style: monoStyle(fontSize: 15, fontWeight: FontWeight.w600, color: color),
          ),
          if (cents != null) ...[
            const SizedBox(width: 6),
            Text(
              cents.abs() <= onPitchCents ? 'on pitch' : '${cents > 0 ? '+' : ''}$cents¢',
              style: monoStyle(fontSize: 11, color: color),
            ),
          ],
        ],
      ),
    );
  }

  Widget _lyrics(Song song) {
    final c = context.colors;
    return Container(
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(color: c.card, borderRadius: BorderRadius.circular(AppRadius.lg)),
      // Not a lazy list: scrolling to the active line needs every line laid out.
      child: SingleChildScrollView(
        controller: _scroll,
        padding: const EdgeInsets.fromLTRB(8, 20, 8, 120),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [for (var i = 0; i < song.lines.length; i++) _lyricLine(song, i)],
        ),
      ),
    );
  }

  Widget _lyricLine(Song song, int i) {
    final c = context.colors;
    final l = song.lines[i];
    final mine = isUserLine(l.part, widget.args.choice);
    final active = i == _activeIndex;
    final past = _activeIndex >= 0 && i < _activeIndex;
    final next = _activeIndex >= 0 && i == _activeIndex + 1;
    final color = song.isDuet ? c.part(l.part) : c.text;
    final newSection = i == 0 || song.lines[i - 1].section != l.section;
    final looped = l.id == _loopLineId;

    final base = (active ? context.text.headlineMedium : context.text.titleLarge)?.copyWith(
      fontWeight: FontWeight.w600,
      height: 1.25,
    );
    final words = i < _words.length ? _words[i] : const <WordTiming>[];
    final text = active && words.isNotEmpty
        ? TypedLine(
            words: words,
            now: _now,
            style: base ?? const TextStyle(),
            color: !mine
                ? c.textMuted
                : song.isDuet
                ? color
                : c.accent,
            textColor: mine ? c.text : c.textMuted,
          )
        : Text(l.text, style: base?.copyWith(color: mine || next ? c.text : c.textMuted));

    final tagStyle = TextStyle(fontSize: 11, fontWeight: FontWeight.w500, color: c.textFaint);
    return Padding(
      key: _lineKeys[l.id],
      padding: const EdgeInsets.only(bottom: 4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (newSection)
            Padding(
              padding: EdgeInsets.fromLTRB(12, i == 0 ? 0 : 14, 12, 4),
              child: Text(
                sectionLabel[l.section]!.toUpperCase(),
                style: context.text.labelSmall?.copyWith(color: c.textFaint, letterSpacing: 1),
              ),
            ),
          AnimatedOpacity(
            duration: const Duration(milliseconds: 200),
            opacity: active
                ? 1
                : past
                ? 0.4
                : next
                ? 0.9
                : 0.6,
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 250),
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(AppRadius.md),
                border: Border.all(color: looped ? c.tint(c.accent, 60) : Colors.transparent),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      if (active)
                        ValueListenableBuilder<double>(
                          valueListenable: _now,
                          builder: (context, t, _) => _lineTag(_activeTag(l, t), strong: true),
                        )
                      else if (next)
                        _lineTag('Next'),
                      if (active || next) const SizedBox(width: 6),
                      if (song.isDuet)
                        if (mine) ...[
                          Container(
                            width: 6,
                            height: 6,
                            decoration: BoxDecoration(color: color, shape: BoxShape.circle),
                          ),
                          const SizedBox(width: 6),
                          Text(
                            l.part == Part.both
                                ? 'Together'
                                : widget.args.choice == SingChoice.both
                                ? partLabel[l.part]!
                                : 'Your part',
                            style: tagStyle.copyWith(color: color),
                          ),
                        ] else
                          Text(
                            '${song.source == SongSource.catalog ? 'Original' : 'AI'} · ${partLabel[l.part]}',
                            style: tagStyle,
                          ),
                      const Spacer(),
                      if (looped) Icon(Icons.repeat_rounded, size: 14, color: c.accent),
                    ],
                  ),
                  const SizedBox(height: 4),
                  text,
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  /// "Now" while the line is sung, else the seconds until it starts.
  String _activeTag(LyricLine l, double t) {
    final wait = l.startMs - t;
    return !_isTimed(l)
        ? 'Get ready'
        : wait > 0
        ? 'In ${(wait / 1000 / _tempo).ceil()}'
        : 'Now';
  }

  Widget _lineTag(String label, {bool strong = false}) {
    final c = context.colors;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(
        color: strong ? c.text : c.tint(c.text, 10),
        borderRadius: BorderRadius.circular(AppRadius.full),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontSize: 11,
          fontWeight: FontWeight.w600,
          color: strong ? c.bg : c.text,
          fontFeatures: const [FontFeature.tabularFigures()],
        ),
      ),
    );
  }

  Widget _controls(Song song) {
    final c = context.colors;
    final playing = _phase == _Phase.playing;
    return Container(
      padding: EdgeInsets.fromLTRB(16, 12, 16, 12 + MediaQuery.paddingOf(context).bottom),
      decoration: BoxDecoration(
        color: c.bg,
        border: Border(top: BorderSide(color: c.separator, width: 0.5)),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Row(
            children: [
              Expanded(
                flex: 3,
                child: _Stepper(
                  label: 'Key',
                  value: transposeKey(song.key, _transpose),
                  sub: _transpose == 0 ? 'original' : '${_transpose > 0 ? '+' : ''}$_transpose st',
                  onMinus: _transpose > -6 ? () => _changeSettings(() => _transpose--) : null,
                  onPlus: _transpose < 6 ? () => _changeSettings(() => _transpose++) : null,
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                flex: 3,
                child: _Stepper(
                  label: 'Tempo',
                  value: '${(_tempo * 100).round()}%',
                  sub: '${(song.bpm * _tempo).round()} bpm',
                  onMinus: _tempo > 0.76 ? () => _setTempo(((_tempo - 0.05) * 100).round() / 100) : null,
                  onPlus: _tempo < 1.24 ? () => _setTempo(((_tempo + 0.05) * 100).round() / 100) : null,
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                flex: 2,
                child: _ToggleTile(
                  icon: Icons.record_voice_over_outlined,
                  label: 'Guide',
                  on: _guide,
                  onTap: () => _changeSettings(() => _guide = !_guide),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                flex: 2,
                child: _ToggleTile(
                  icon: Icons.repeat_one_rounded,
                  label: 'Loop line',
                  on: _loopLineId != null,
                  onTap: _toggleLoop,
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceEvenly,
            children: [
              _RoundButton(icon: Icons.replay_rounded, label: 'Restart', onTap: _restart),
              Semantics(
                button: true,
                label: playing ? 'Pause' : 'Play',
                excludeSemantics: true,
                child: Pressable(
                  onTap: _phase == _Phase.loading || _phase == _Phase.countdown ? null : _togglePlay,
                  child: Container(
                    width: 64,
                    height: 64,
                    decoration: BoxDecoration(color: c.accent, shape: BoxShape.circle),
                    child: Icon(playing ? Icons.pause_rounded : Icons.play_arrow_rounded, size: 34, color: c.accentInk),
                  ),
                ),
              ),
              _RoundButton(
                icon: Icons.stop_rounded,
                label: 'Finish',
                onTap: _phase == _Phase.loading || _phase == _Phase.ready ? null : () => _finish(),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _countdownOverlay() {
    final c = context.colors;
    return Positioned.fill(
      child: IgnorePointer(
        child: Container(
          color: c.bg.withValues(alpha: 0.72),
          alignment: Alignment.center,
          child: TweenAnimationBuilder<double>(
            key: ValueKey(_countdown),
            tween: Tween(begin: 1.25, end: 1),
            duration: const Duration(milliseconds: 350),
            curve: Curves.easeOutCubic,
            builder: (context, s, child) => Transform.scale(scale: s, child: child),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text('$_countdown', style: displayStyle(fontSize: 112, color: c.text, height: 1)),
                const SizedBox(height: 12),
                Text(
                  _loopLine != null ? 'Practising one line at ${(_tempo * 100).round()}%' : 'Get ready to sing',
                  style: context.text.bodyLarge?.copyWith(color: c.textMuted),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _busyOverlay() {
    final c = context.colors;
    final finishing = _phase == _Phase.finishing;
    return Positioned.fill(
      child: Container(
        color: c.bg.withValues(alpha: 0.88),
        alignment: Alignment.center,
        padding: const EdgeInsets.symmetric(horizontal: 32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const SizedBox(width: 28, height: 28, child: CircularProgressIndicator(strokeWidth: 2.5)),
            const SizedBox(height: 18),
            Text(
              finishing ? 'Scoring your take…' : 'Warming up your AI partner…',
              style: context.text.titleLarge,
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 4),
            Text(
              finishing
                  ? 'Checking pitch, timing and stability'
                  : 'Building the backing in ${transposeKey(_song!.key, _transpose)}',
              style: context.text.bodyMedium?.copyWith(color: c.textMuted),
              textAlign: TextAlign.center,
            ),
          ],
        ),
      ),
    );
  }
}

/// One tap to sing at [_SingStudioScreenState._slowTempo], one more to go back.
class _SlowButton extends StatelessWidget {
  const _SlowButton({required this.on, required this.onTap});

  final bool on;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final fg = on ? c.accentInk : c.text;
    return Semantics(
      button: true,
      toggled: on,
      enabled: onTap != null,
      label: 'Slow',
      excludeSemantics: true,
      onTap: onTap,
      child: Pressable(
        // The speed change gives its own tap feedback.
        haptic: false,
        onTap: onTap,
        child: Container(
          height: 48,
          padding: const EdgeInsets.symmetric(horizontal: 6),
          alignment: Alignment.center,
          color: Colors.transparent,
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 150),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
            decoration: BoxDecoration(
              color: on ? c.accent : c.bg.withValues(alpha: 0.9),
              borderRadius: BorderRadius.circular(AppRadius.full),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.slow_motion_video_rounded, size: 16, color: fg),
                const SizedBox(width: 6),
                Text(
                  'Slow',
                  style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: fg),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _Stepper extends StatelessWidget {
  const _Stepper({required this.label, required this.value, required this.sub, this.onMinus, this.onPlus});

  final String label;
  final String value;
  final String sub;
  final VoidCallback? onMinus;
  final VoidCallback? onPlus;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    Widget btn(IconData icon, VoidCallback? onTap, String tip) => Semantics(
      button: true,
      enabled: onTap != null,
      label: '$label $tip',
      excludeSemantics: true,
      child: InkResponse(
        onTap: onTap,
        radius: 20,
        child: Padding(
          padding: const EdgeInsets.all(4),
          child: Icon(icon, size: 18, color: onTap == null ? c.tint(c.textFaint, 50) : c.text),
        ),
      ),
    );
    return Container(
      height: 64,
      padding: const EdgeInsets.symmetric(horizontal: 2, vertical: 2),
      decoration: BoxDecoration(color: c.card, borderRadius: BorderRadius.circular(AppRadius.md)),
      child: Row(
        children: [
          btn(Icons.remove_rounded, onMinus, 'down'),
          Expanded(
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Text(
                  label,
                  style: TextStyle(fontSize: 11, color: c.textMuted, fontWeight: FontWeight.w500),
                ),
                const SizedBox(height: 1),
                FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(
                    value,
                    style: monoStyle(fontSize: 14, fontWeight: FontWeight.w600, color: c.text),
                  ),
                ),
                FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(
                    sub,
                    style: monoStyle(fontSize: 10, fontWeight: FontWeight.w400, color: c.textFaint),
                  ),
                ),
              ],
            ),
          ),
          btn(Icons.add_rounded, onPlus, 'up'),
        ],
      ),
    );
  }
}

class _ToggleTile extends StatelessWidget {
  const _ToggleTile({required this.icon, required this.label, required this.on, required this.onTap});

  final IconData icon;
  final String label;
  final bool on;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Semantics(
      button: true,
      toggled: on,
      child: Pressable(
        onTap: onTap,
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 150),
          height: 64,
          decoration: BoxDecoration(
            color: on ? c.accentSoft : c.card,
            borderRadius: BorderRadius.circular(AppRadius.md),
            border: Border.all(color: on ? c.accent : c.border),
          ),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(icon, size: 19, color: on ? c.accent : c.textMuted),
              const SizedBox(height: 4),
              FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(
                  label,
                  style: TextStyle(fontSize: 11, fontWeight: FontWeight.w500, color: on ? c.text : c.textMuted),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _RoundButton extends StatelessWidget {
  const _RoundButton({required this.icon, required this.label, this.onTap});

  final IconData icon;
  final String label;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final enabled = onTap != null;
    return Pressable(
      onTap: onTap,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 48,
            height: 48,
            decoration: BoxDecoration(color: c.card, shape: BoxShape.circle),
            child: Icon(icon, size: 22, color: enabled ? c.text : c.tint(c.textFaint, 60)),
          ),
          const SizedBox(height: 4),
          Text(label, style: TextStyle(fontSize: 11, color: enabled ? c.textMuted : c.textFaint)),
        ],
      ),
    );
  }
}
