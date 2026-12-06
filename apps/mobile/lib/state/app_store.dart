import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';

import '../api/api_client.dart';
import '../api/api_config.dart';
import '../api/kv_store.dart';
import '../audio/temp_wav_stub.dart' if (dart.library.io) '../audio/temp_wav_io.dart';
import '../core/core.dart';
import 'create_song_form.dart';
import 'ideas_store.dart';

export '../api/api_exception.dart';
export '../api/api_client.dart' show StyleSamples, newIdempotencyKey;
export '../api/api_models.dart';

enum LoadState { idle, loading, ready, error }

/// Light / dark preference. Light is the default (like the web).
enum AppThemeMode {
  system,
  light,
  dark;

  static AppThemeMode parse(String? v) =>
      AppThemeMode.values.where((m) => m.name == v).firstOrNull ?? AppThemeMode.light;
}

/// Progress of `PUT /api/takes/:id/audio` for a take recorded on this device.
enum TakeUploadState { uploading, done, failed }

/// A take's recording kept on this device: a temp WAV file on native
/// platforms, or the bytes themselves on the web.
class LocalRecording {
  const LocalRecording({this.path, this.bytes, required this.mimeType});
  final String? path;
  final Uint8List? bytes;
  final String mimeType;
}

/// Load status of one server-backed collection.
class Resource {
  LoadState state = LoadState.idle;
  ApiException? error;

  bool get isLoading => state == LoadState.loading;
  bool get hasError => state == LoadState.error;
  bool get isReady => state == LoadState.ready;

  /// Nothing to show yet (first load running or not started).
  bool get isPending => state == LoadState.idle || state == LoadState.loading;

  void _reset() {
    state = LoadState.idle;
    error = null;
  }
}

/// App state, hydrated from and persisted through the SongMate API.
///
/// Every mutation goes to the server first; the store then keeps the server's
/// answer. Methods throw [ApiException] so screens can show the message.
class AppStore extends ChangeNotifier {
  AppStore({required this.api, KeyValueStore? storage}) : _storage = storage ?? MemoryKeyValueStore() {
    api.onSessionExpired = _onSessionExpired;
  }

  static const onboardedKey = 'songmate.onboarded';
  static const themeModeKey = 'songmate.themeMode';
  static const recentSearchesKey = 'melody.recentSearches';

  /// How many searches Sing remembers.
  static const maxRecentSearches = 8;

  final ApiClient api;
  final KeyValueStore _storage;

  /// Ideas written on the Create screen (kept on the device, synced to the account).
  late final ideas = IdeasStore(api: api, storage: _storage);

  /// The idea open on the Create screen.
  late final createIdea = CreateIdea(ideas);

  final List<Song> _songs = [];
  final List<Take> _takes = [];
  final Map<String, LocalRecording> _recordings = {};
  final Map<String, TakeUploadState> _uploads = {};
  VoiceProfile? _profile;
  final List<Exercise> _plan = [];
  final List<ProgressPoint> _progress = [];

  final me = Resource();
  final songsRes = Resource();
  final takesRes = Resource();
  final planRes = Resource();
  final progressRes = Resource();

  /// Bumped on sign in / out so late answers from the old session are dropped.
  int _session = 0;

  ApiUser? user;
  bool onboarded = false;

  /// [init] has restored the saved session (used to avoid a welcome-screen flash).
  bool booted = false;

  /// `GET /api/coach/plan` answered `409 no_voice_profile`.
  bool planNeedsVoiceTest = false;

  /// The plan came from the stateless `POST /api/coach/plan` (older server),
  /// so "done" ticks are kept on this device only.
  bool _planIsLocal = false;

  /// `GET /api/me` is not available on this server: use guest defaults.
  bool _meMissing = false;

  /// `billing` from `GET /api/me`. Null until loaded, and on servers that
  /// predate billing (treated as everything free).
  BillingInfo? billing;

  /// Selected bottom-nav tab in the main shell.
  int tab = 0;

  /// Light / dark / follow-the-system. Persisted; light by default.
  AppThemeMode themeMode = AppThemeMode.light;

  /// The songs searched for on Sing, newest first, kept on this device only.
  List<String> recentSearches = const [];

  // ---------------------------------------------------------------- getters

  List<Song> get songs => List.unmodifiable(_songs);
  List<Take> get takes => List.unmodifiable(_takes);
  VoiceProfile? get profile => _profile;
  List<Exercise> get dailyPlan => List.unmodifiable(_plan);
  List<ProgressPoint> get progress => List.unmodifiable(_progress);

  bool get signedIn => user != null && !user!.isGuest;
  bool get isGuest => !signedIn;
  String get userName => user?.displayName ?? 'Guest';
  String? get email => user?.email;
  int get streakDays => user?.streakDays ?? 0;

  /// Whether to show credits, plan and upgrade UI at all. False while
  /// everything is free (the server default) and on older servers.
  bool get billingEnabled => billing?.enabled ?? false;

  /// From the server only (there is no way to change it in the app yet).
  String get plan => billing?.plan ?? user?.plan ?? 'free';
  int get songCredits => billing?.songCredits ?? user?.songCredits ?? 0;

  /// The server's answer; true while billing is off or still loading (the server decides).
  bool get canCreateSong => !billingEnabled || billing!.canCreateSong;

  /// Billing is on and today's free songs are used up.
  bool get outOfCredits => !canCreateSong;

  /// Profile used for key suggestions etc. (falls back to the mock baseline).
  VoiceProfile get effectiveProfile => _profile ?? mockProfile;

  Song? songById(String id) {
    for (final s in _songs) {
      if (s.id == id) return s;
    }
    return null;
  }

  Take? takeById(String id) {
    for (final t in _takes) {
      if (t.id == id) return t;
    }
    return null;
  }

  List<Take> takesFor(String songId) => _takes.where((t) => t.songId == songId).toList();

  /// Most recent take (by createdAt) – used for "continue singing".
  Take? get lastTake {
    if (_takes.isEmpty) return null;
    final sorted = [..._takes]..sort((a, b) => b.createdAt.compareTo(a.createdAt));
    return sorted.first;
  }

  /// Saves the server address used from the next launch (Profile → Server);
  /// `null` goes back to the build's default. Returns the cleaned address, or
  /// throws [FormatException] when [address] isn't a usable http(s) URL.
  Future<String?> saveApiBaseUrl(String? address) async {
    if (address == null || address.trim().isEmpty) {
      await _storage.set(apiBaseUrlKey, null);
      return null;
    }
    final url = normalizeApiBaseUrl(address);
    if (url == null) throw const FormatException('Enter an address like https://example.trycloudflare.com');
    await _storage.set(apiBaseUrlKey, url);
    return url;
  }

  // ---------------------------------------------------------------- lifecycle

  /// Restores the session and starts loading everything.
  Future<void> init() async {
    themeMode = AppThemeMode.parse(await _storage.get(themeModeKey));
    if (themeMode != AppThemeMode.light) notifyListeners();
    recentSearches = _parseRecentSearches(await _storage.get(recentSearchesKey));
    await api.init();
    unawaited(ideas.init());
    onboarded = api.hasToken || await _storage.get(onboardedKey) == '1';
    booted = true;
    notifyListeners();
    unawaited(refreshAll());
  }

  /// (Re)loads every collection. Errors end up in the [Resource]s.
  Future<void> refreshAll() async {
    await Future.wait([loadMe(), loadSongs(), loadTakes(), loadProgress()]);
    await loadPlan();
  }

  void setThemeMode(AppThemeMode mode) {
    if (themeMode == mode) return;
    themeMode = mode;
    unawaited(_storage.set(themeModeKey, mode.name));
    notifyListeners();
  }

  static List<String> _parseRecentSearches(String? raw) {
    if (raw == null) return const [];
    try {
      final list = jsonDecode(raw);
      if (list is! List) return const [];
      return List.unmodifiable(list.whereType<String>().take(maxRecentSearches));
    } catch (_) {
      return const [];
    }
  }

  void _setRecentSearches(List<String> list) {
    recentSearches = List.unmodifiable(list.take(maxRecentSearches));
    unawaited(_storage.set(recentSearchesKey, recentSearches.isEmpty ? null : jsonEncode(recentSearches)));
    notifyListeners();
  }

  /// Puts a search first; the same words in another case count as the same search.
  void addRecentSearch(String query) {
    final q = query.trim();
    if (q.isEmpty || (recentSearches.isNotEmpty && recentSearches.first == q)) return;
    _setRecentSearches([q, ...recentSearches.where((r) => r.toLowerCase() != q.toLowerCase())]);
  }

  void removeRecentSearch(String query) => _setRecentSearches(recentSearches.where((r) => r != query).toList());

  void clearRecentSearches() => _setRecentSearches(const []);

  void setTab(int i) {
    if (tab == i) return;
    tab = i;
    notifyListeners();
  }

  void completeOnboarding() {
    onboarded = true;
    tab = 0;
    unawaited(_storage.set(onboardedKey, '1'));
    notifyListeners();
  }

  /// Runs [body] for [r]: shows `loading` unless [silent] (a background
  /// refresh keeps the current data on screen), records errors.
  Future<void> _load(Resource r, Future<void> Function(bool Function() stale) body, {bool silent = false}) async {
    final session = _session;
    bool stale() => session != _session;
    if (!silent || !r.isReady) {
      r.state = LoadState.loading;
      r.error = null;
      notifyListeners();
    }
    try {
      await body(stale);
      if (stale()) return;
      r.state = LoadState.ready;
      r.error = null;
    } on ApiException catch (e) {
      if (stale()) return;
      // A failed background refresh keeps the data that is already shown.
      if (!(silent && r.isReady)) {
        r.state = LoadState.error;
        r.error = e;
      }
    }
    notifyListeners();
  }

  Future<void> loadMe({bool silent = false}) => _load(me, (stale) async {
    try {
      final res = await api.me();
      if (stale()) return;
      _meMissing = false;
      user = res.user;
      if (!res.user.isGuest) unawaited(ideas.signedIn(res.user.id));
      billing = res.billing;
      _profile = res.voiceProfile;
    } on ApiException catch (e) {
      // Older server without /api/me: everyone is the shared guest.
      if (e.code != 'not_found' || !e.message.startsWith('No route')) rethrow;
      _meMissing = true;
      billing = null;
      user = const ApiUser(
        id: 'guest',
        email: null,
        displayName: 'Guest',
        plan: 'free',
        songCredits: 3,
        streakDays: 0,
        isGuest: true,
      );
    }
  }, silent: silent);

  Future<StyleSamples>? _styleSamples;

  /// The samples to listen to while choosing a style, asked for once (again after a failure).
  Future<StyleSamples> styleSamples() => _styleSamples ??= api.styleSamples().onError((Object e, StackTrace st) {
    _styleSamples = null;
    Error.throwWithStackTrace(e, st);
  });

  Future<void> loadSongs({bool silent = false}) => _load(songsRes, (stale) async {
    final list = await api.listSongs();
    if (stale()) return;
    _songs
      ..clear()
      ..addAll(list);
  }, silent: silent);

  Future<void> loadTakes({bool silent = false}) => _load(takesRes, (stale) async {
    final list = await api.listTakes();
    if (stale()) return;
    _takes
      ..clear()
      ..addAll(list);
  }, silent: silent);

  Future<void> loadProgress({bool silent = false}) => _load(progressRes, (stale) async {
    try {
      final list = await api.progress(days: 14);
      if (stale()) return;
      _progress
        ..clear()
        ..addAll(list);
    } on ApiException catch (e) {
      if (!_isMissingRoute(e)) rethrow;
      _progress.clear(); // older server: no history yet
    }
  }, silent: silent);

  Future<void> loadPlan({bool refresh = false, bool silent = false}) => _load(planRes, (stale) async {
    List<Exercise> list;
    var local = false;
    var needsTest = false;
    try {
      list = await api.coachPlan(refresh: refresh);
    } on ApiException catch (e) {
      if (e.code == 'no_voice_profile') {
        list = const [];
        needsTest = true;
      } else if (_isMissingRoute(e)) {
        // Older server: build the plan statelessly from what we have.
        final p = _profile;
        if (p == null) {
          list = const [];
          needsTest = true;
        } else {
          list = await api.buildCoachPlan(p, _takes);
          local = true;
        }
      } else {
        rethrow;
      }
    }
    if (stale()) return;
    planNeedsVoiceTest = needsTest;
    _planIsLocal = local;
    _plan
      ..clear()
      ..addAll(list);
  }, silent: silent);

  static bool _isMissingRoute(ApiException e) => e.status == 404 && e.message.startsWith('No route');

  // ---------------------------------------------------------------- auth

  Future<void> signIn({required String email, required String password}) async {
    final r = await api.login(email: email, password: password);
    _afterAuth(r.user);
  }

  Future<void> signUp({required String email, required String password, String? displayName}) async {
    final r = await api.signup(email: email, password: password, displayName: displayName);
    _afterAuth(r.user);
  }

  /// Signs in with an emailed code, or makes the account (from this device's guest) when the email is new.
  Future<AuthResult> signInWithEmailCode({required String email, required String code}) async {
    final r = await api.verifyEmailCode(email, code);
    _afterAuth(r.user);
    return r;
  }

  Future<void> signOut() async {
    await ideas.flush(); // while the token still works
    await api.logout();
    unawaited(ideas.signedOut());
    _resetData();
    unawaited(refreshAll());
  }

  void _afterAuth(ApiUser u) {
    _resetData();
    user = u;
    if (!u.isGuest) unawaited(ideas.signedIn(u.id));
    onboarded = true;
    unawaited(_storage.set(onboardedKey, '1'));
    unawaited(refreshAll());
  }

  void _onSessionExpired() {
    _resetData();
    unawaited(refreshAll());
  }

  /// "Clear this phone": drops take recordings, an unsent voice-test
  /// recording and every cached list, then loads the account again. The
  /// saved sign-in is kept, and so is the signed-in user while it reloads.
  Future<void> clearLocalData() async {
    final keep = user;
    _resetData();
    user = keep;
    notifyListeners();
    await refreshAll();
  }

  void _resetData() {
    _session++;
    _songs.clear();
    _takes.clear();
    _clearRecordings();
    _plan.clear();
    _progress.clear();
    _profile = null;
    _clearConsentUpload();
    user = null;
    billing = null;
    planNeedsVoiceTest = false;
    for (final r in [me, songsRes, takesRes, planRes, progressRes]) {
      r._reset();
    }
    notifyListeners();
  }

  // ---------------------------------------------------------------- songs

  void _upsert(Song song) {
    final i = _songs.indexWhere((s) => s.id == song.id);
    if (i >= 0) {
      _songs[i] = song;
    } else {
      _songs.insert(0, song);
    }
  }

  /// Local-only update (e.g. optimistic edits while a save is in flight).
  void upsertSong(Song song) {
    _upsert(song);
    notifyListeners();
  }

  /// `POST /api/songs/draft`: the AI writes lyrics and assigns parts, or,
  /// when [CreateSongInput.lyrics] is set, the user's chosen lyrics are used
  /// as they are (with [CreateSongInput.instruments] and
  /// [CreateSongInput.ownVoice]; the latter fails with 409
  /// `no_voice_recording` before the voice test).
  ///
  /// Pass the same [idempotencyKey] when retrying the same request so it can't
  /// create (or pay for) a second song. On 402 `out_of_credits` the account is
  /// reloaded (so [outOfCredits] is current), then the error is rethrown.
  Future<Song> createDraft(CreateSongInput input, {String? idempotencyKey}) async {
    final Song song;
    try {
      song = await api.draftSong(input, voiceProfile: _profile, idempotencyKey: idempotencyKey);
    } on ApiException catch (e) {
      if (e.isOutOfCredits) {
        final b = BillingInfo.tryParse(e.details);
        if (b != null) {
          billing = b;
          notifyListeners();
        }
        await loadMe(silent: true);
      }
      rethrow;
    }
    _upsert(song);
    notifyListeners();
    if (!_meMissing) unawaited(loadMe(silent: true)); // credits may have changed
    return song;
  }

  /// Fetches one song (fresh audio URLs / status) and stores it.
  Future<Song> refreshSong(String id) async {
    final song = await api.getSong(id);
    upsertSong(song);
    return song;
  }

  /// `PUT /api/songs/:id`; returns the server's re-timed song.
  Future<Song> saveSong(Song song) async {
    final saved = await api.updateSong(song);
    upsertSong(saved);
    return saved;
  }

  Future<Song> regenerateSection(String songId, SectionKind section, {String? instruction}) async {
    final song = await api.regenerateSection(songId, section, instruction: instruction);
    upsertSong(song);
    return song;
  }

  Future<void> deleteSong(String id) async {
    await api.deleteSong(id);
    _songs.removeWhere((s) => s.id == id);
    _takes.removeWhere((t) => t.songId == id); // the server deletes them too
    notifyListeners();
    unawaited(loadProgress(silent: true));
  }

  /// Starts music generation and returns the job id.
  Future<GenerateStart> startGeneration(String songId) async {
    final start = await api.generate(songId);
    final s = songById(songId);
    if (s != null) upsertSong(s.copyWith(status: SongStatus.generating));
    return start;
  }

  /// Polls the job; stores the finished song when it is done.
  Stream<JobView> watchJob(String jobId) async* {
    await for (final job in api.watchJob(jobId)) {
      if (job.status == JobStatus.done) {
        final song = job.song ?? await api.getSong(job.songId);
        upsertSong(song);
      } else if (job.status == JobStatus.failed) {
        // The server puts the song back to draft.
        unawaited(refreshSong(job.songId).then((_) {}, onError: (_) {}));
      }
      yield job;
    }
  }

  // ---------------------------------------------------------------- lyric suggestions + catalog

  /// Whether the voice test's recording is on the profile, so a song can be
  /// sung in the user's own voice (`CreateSongInput.ownVoice`).
  bool get hasVoiceRecording => (_profile?.consentAudioUrl ?? '').isNotEmpty;

  /// `POST /api/songs/suggest`: 4–5 lyric takes on a thought (free).
  Future<List<SongLyrics>> suggestLyrics({
    required String thoughts,
    required Mood mood,
    required Genre genre,
    required Language language,
    required bool isDuet,
    int count = 4,
  }) =>
      api.suggestLyrics(thoughts: thoughts, mood: mood, genre: genre, language: language, isDuet: isDuet, count: count);

  /// `GET /api/catalog/search?q=`. Queries shorter than 2 characters return
  /// nothing without asking the server.
  Future<List<CatalogHit>> searchCatalog(String query) async {
    final q = query.trim();
    if (q.length < 2) return const [];
    return api.searchCatalog(q);
  }

  /// The song in the library imported from this video, if any (the most
  /// usable one: ready first, then still importing).
  Song? catalogSongFor(String videoId) {
    Song? best;
    for (final s in _songs) {
      if (s.catalog?.videoId != videoId) continue;
      if (best == null || _importRank(s.status) > _importRank(best.status)) best = s;
    }
    return best;
  }

  static int _importRank(SongStatus s) => switch (s) {
    SongStatus.ready => 2,
    SongStatus.generating => 1,
    SongStatus.draft => 0,
  };

  /// `POST /api/catalog/songs`: stores the new (`generating`) song and returns
  /// the job to follow with [watchJob].
  Future<CatalogImportResult> importCatalogSong(String videoId) async {
    final r = await api.importCatalogSong(videoId);
    upsertSong(r.song);
    return r;
  }

  // ---------------------------------------------------------------- takes

  /// `POST /api/takes`: the server scores the take against the song.
  Future<Take> submitTake({
    required String songId,
    required SingChoice choice,
    required int transpose,
    required List<PitchSample> samples,
    int? durationMs,
  }) async {
    final take = await api.createTake(
      songId: songId,
      choice: choice,
      transpose: transpose,
      samples: samples,
      durationMs: durationMs,
      voiceProfile: _profile,
    );
    _takes.insert(0, take);
    notifyListeners();
    // The profile, streak and history learn from every take on the server.
    unawaited(loadMe(silent: true));
    unawaited(loadProgress(silent: true));
    return take;
  }

  /// The take's recording made on this device this session, if any. It plays
  /// right away, before (or without) the upload.
  LocalRecording? recordingFor(String takeId) => _recordings[takeId];

  /// Upload progress of the take's recording (null = none made here).
  TakeUploadState? uploadStateFor(String takeId) => _uploads[takeId];

  /// Keeps [audio] (a WAV: the temp file gets a `.wav` extension, which iOS
  /// playback needs) as the take's recording on this device, then uploads it
  /// (`PUT /api/takes/:id/audio`) so it plays anywhere. Never throws: when the
  /// upload fails the take and the local recording stay, and
  /// [uploadStateFor] reports [TakeUploadState.failed] for a quiet notice.
  Future<void> attachRecording(String takeId, Uint8List audio, {required String mimeType}) async {
    final session = _session;
    String? path;
    try {
      path = await writeTempWav(audio, 'songmate_take_${takeId.replaceAll(RegExp(r'[^A-Za-z0-9_-]'), '_')}');
    } catch (e) {
      debugPrint('[recordings] could not keep the take audio on disk: $e');
    }
    if (session != _session) {
      if (path != null) unawaited(deleteTempWav(path));
      return;
    }
    final old = _recordings[takeId]?.path;
    if (old != null && old != path) unawaited(deleteTempWav(old));
    _recordings[takeId] = LocalRecording(path: path, bytes: path == null ? audio : null, mimeType: mimeType);
    _uploads[takeId] = TakeUploadState.uploading;
    notifyListeners();
    try {
      final saved = await api.uploadTakeAudio(takeId, audio, contentType: mimeType);
      if (session != _session) return;
      final i = _takes.indexWhere((t) => t.id == takeId);
      if (i >= 0) _takes[i] = saved;
      _uploads[takeId] = TakeUploadState.done;
    } catch (e) {
      debugPrint('[recordings] take audio upload failed: $e');
      if (session != _session) return;
      _uploads[takeId] = TakeUploadState.failed;
    }
    notifyListeners();
  }

  void _clearRecordings() {
    for (final r in _recordings.values) {
      final p = r.path;
      if (p != null) unawaited(deleteTempWav(p));
    }
    _recordings.clear();
    _uploads.clear();
  }

  /// A take scored on this device only (loop practice of a single line).
  void addLocalTake(Take take) {
    _takes.insert(0, take);
    notifyListeners();
  }

  /// A take from the cache, or `GET /api/takes/:id`.
  Future<Take> fetchTake(String id) async {
    final cached = takeById(id);
    if (cached != null) return cached;
    final take = await api.getTake(id);
    if (takeById(id) == null) {
      _takes.add(take);
      notifyListeners();
    }
    return take;
  }

  // ---------------------------------------------------------------- voice

  Future<VoiceAnalysis> analyzeVoice(List<PitchSample> samples) => api.analyzeVoice(samples);

  /// `PUT /api/profile/voice`, then rebuilds the coach plan for the new range.
  Future<VoiceProfile> saveVoiceProfile(VoiceProfile profile) async {
    VoiceProfile saved;
    try {
      saved = await api.saveVoiceProfile(profile);
    } on ApiException catch (e) {
      if (!_isMissingRoute(e)) rethrow;
      saved = profile; // older server: keep it on this device
    }
    _profile = saved;
    _clearConsentUpload(); // a new test brings its own consent recording (or none)
    notifyListeners();
    unawaited(loadPlan(refresh: true));
    return saved;
  }

  /// Progress of the consent-phrase upload from this session's voice test
  /// (null = none made, or the server doesn't take consent audio).
  TakeUploadState? consentUploadState;

  /// The consent recording kept for [retryConsentUpload] after a failure.
  ({Uint8List audio, String mimeType})? _pendingConsent;

  /// Uploads the voice test's consent-phrase recording
  /// (`PUT /api/profile/voice/consent-audio`) after [saveVoiceProfile].
  /// Never throws: a failure keeps the profile as it is (without
  /// `consentAudioUrl`), sets [consentUploadState] to
  /// [TakeUploadState.failed] and keeps the audio for [retryConsentUpload].
  Future<void> attachConsentRecording(Uint8List audio, {required String mimeType}) async {
    final session = _session;
    _pendingConsent = (audio: audio, mimeType: mimeType);
    consentUploadState = TakeUploadState.uploading;
    notifyListeners();
    try {
      final saved = await api.uploadConsentAudio(audio, contentType: mimeType);
      if (session != _session || _profile == null) return; // signed out / voice data deleted meanwhile
      _profile = saved;
      _pendingConsent = null;
      consentUploadState = TakeUploadState.done;
    } catch (e) {
      debugPrint('[voice] consent audio upload failed: $e');
      if (session != _session || _profile == null) return;
      if (e is ApiException && (_isMissingRoute(e) || e.code == 'no_voice_profile')) {
        // Older server, or the profile only lives on this device: nothing to retry.
        _pendingConsent = null;
        consentUploadState = null;
      } else {
        consentUploadState = TakeUploadState.failed;
      }
    }
    notifyListeners();
  }

  /// Uploads the consent recording again after a failed [attachConsentRecording].
  Future<void> retryConsentUpload() async {
    final p = _pendingConsent;
    if (p == null || consentUploadState == TakeUploadState.uploading) return;
    await attachConsentRecording(p.audio, mimeType: p.mimeType);
  }

  void _clearConsentUpload() {
    _pendingConsent = null;
    consentUploadState = null;
  }

  /// "Delete my voice data": `DELETE /api/profile/voice`.
  Future<void> deleteVoiceData() async {
    try {
      await api.deleteVoiceProfile();
    } on ApiException catch (e) {
      if (!_isMissingRoute(e)) rethrow;
    }
    _profile = null;
    _clearConsentUpload();
    notifyListeners();
    unawaited(loadPlan());
  }

  // ---------------------------------------------------------------- coach

  /// Optimistically ticks an exercise and saves it (`PATCH /api/exercises/:id`).
  Future<void> setExerciseDone(String id, bool done) async {
    final i = _plan.indexWhere((e) => e.id == id);
    if (i < 0) return;
    final before = _plan[i];
    _plan[i] = before.copyWith(done: done);
    notifyListeners();
    if (_planIsLocal) return;
    try {
      final saved = await api.setExerciseDone(id, done);
      final j = _plan.indexWhere((e) => e.id == id);
      if (j >= 0) _plan[j] = saved;
      notifyListeners();
      unawaited(loadProgress(silent: true));
    } on ApiException {
      final j = _plan.indexWhere((e) => e.id == id);
      if (j >= 0) _plan[j] = before;
      notifyListeners();
      rethrow;
    }
  }

  Future<void> toggleExercise(String id) async {
    final e = _plan.where((e) => e.id == id).firstOrNull;
    if (e == null) return;
    await setExerciseDone(id, !(e.done ?? false));
  }

  Future<void> completeExercise(String id) async {
    final e = _plan.where((e) => e.id == id).firstOrNull;
    if (e == null || (e.done ?? false)) return;
    await setExerciseDone(id, true);
  }
}

/// Exposes the [AppStore] to the widget tree.
class AppScope extends InheritedNotifier<AppStore> {
  const AppScope({super.key, required AppStore store, required super.child}) : super(notifier: store);

  /// Subscribes the caller to store changes.
  static AppStore of(BuildContext context) => context.dependOnInheritedWidgetOfExactType<AppScope>()!.notifier!;

  /// Reads the store without subscribing (for callbacks).
  static AppStore read(BuildContext context) => context.getInheritedWidgetOfExactType<AppScope>()!.notifier!;
}

/// The part a singer with this voice type would usually take in a duet.
SingChoice suggestedChoice(VoiceProfile? p) {
  if (p == null) return SingChoice.male;
  switch (p.voiceType) {
    case VoiceType.bass:
    case VoiceType.baritone:
    case VoiceType.tenor:
      return SingChoice.male;
    case VoiceType.alto:
    case VoiceType.mezzo:
    case VoiceType.soprano:
      return SingChoice.female;
  }
}

/// Suggested transpose for [song] so the user's lines sit in their comfort range.
int suggestedTranspose(Song song, VoiceProfile p, SingChoice choice) {
  final mine = linesForChoice(song.lines, choice);
  final midis = [
    for (final l in mine)
      for (final n in l.notes) n.midi,
  ];
  if (midis.isEmpty) return 0;
  final r = rangeOf(midis);
  return bestTranspose(r.low, r.high, p.comfortLowMidi, p.comfortHighMidi);
}
