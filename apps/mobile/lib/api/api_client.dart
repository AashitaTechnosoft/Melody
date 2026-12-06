import 'dart:async';
import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

import '../core/core.dart';
import 'api_exception.dart';
import 'api_models.dart';
import 'tools_models.dart';
import 'kv_store.dart';

export 'api_exception.dart';
export 'api_models.dart';
export 'tools_models.dart';

/// Style → mood → the URL of a short sung sample; styles and moods without one are left out.
typedef StyleSamples = Map<Genre, Map<Mood, String>>;

/// Typed client for the SongMate API (see apps/api/README.md).
///
/// * JSON in, JSON out; every failure becomes an [ApiException].
/// * Sends `Authorization: Bearer <token>`: the account's when signed in,
///   otherwise this device's own guest (made with POST /api/auth/guest on the
///   first call, so nobody else sees what the guest makes). Without either
///   (an older server, or too many new guests) the server uses a shared guest.
/// * The tokens are persisted in [KeyValueStore] under [tokenKey] and [guestTokenKey].
class ApiClient {
  ApiClient({
    required String baseUrl,
    http.Client? httpClient,
    KeyValueStore? storage,
    this.timeout = const Duration(seconds: 20),
    this.aiTimeout = const Duration(seconds: 150),
    this.uploadTimeout = const Duration(minutes: 3),
    this.deviceGuest = false,
  }) : baseUrl = baseUrl.endsWith('/') ? baseUrl.substring(0, baseUrl.length - 1) : baseUrl,
       _http = httpClient ?? http.Client(),
       _storage = storage ?? MemoryKeyValueStore();

  static const tokenKey = 'songmate.authToken';

  /// This device's guest, kept apart so signing out of an account goes back to it.
  static const guestTokenKey = 'songmate.guestToken';

  final String baseUrl;
  final http.Client _http;
  final KeyValueStore _storage;

  /// Default timeout for plain CRUD calls.
  final Duration timeout;

  /// Timeout for calls that may run an LLM (draft, rewrite, takes, plan).
  final Duration aiTimeout;

  /// Timeout for audio uploads (several MB on a phone connection).
  final Duration uploadTimeout;

  /// Start a guest of this device's own (POST /api/auth/guest) before the first call without a token.
  /// Off: calls without a token go to the server's shared guest (as tests expect).
  final bool deviceGuest;

  String? _token;
  String? _guestToken;
  Future<void>? _guestStarting;

  /// Called when the server rejects the stored token (401 on a normal call).
  void Function()? onSessionExpired;

  /// The token sent with requests: the account's, or this device's guest.
  String? get token => _token;

  /// Signed in to an account (not this device's guest).
  bool get hasToken => _token != null && _token != _guestToken;

  /// This device's guest token, once there is one.
  String? get guestToken => _guestToken;

  /// Loads the persisted tokens. Call once before the first request.
  Future<void> init() async {
    _guestToken = await _storage.get(guestTokenKey);
    _token = await _storage.get(tokenKey) ?? _guestToken;
  }

  Future<void> setToken(String? token) async {
    _token = token;
    await _storage.set(tokenKey, token == _guestToken ? null : token);
  }

  Future<void> _setGuestToken(String? token) async {
    _guestToken = token;
    await _storage.set(guestTokenKey, token);
  }

  /// Makes sure there is a session: this device's guest again, or a new guest the first time.
  /// When the server can't make one (an older server, too many new guests, offline), the call
  /// goes without a token and the server answers as its shared guest.
  Future<void> _ensureSession() async {
    if (_token != null || !deviceGuest) return;
    if (_guestToken != null) {
      _token = _guestToken;
      return;
    }
    final starting = _guestStarting ??= () async {
      try {
        final j = await _send('POST', '/api/auth/guest', session: false);
        final r = _parse(j, (j) => AuthResult.fromJson(_map(j)));
        await _setGuestToken(r.token);
        _token ??= r.token;
      } on ApiException {
        // No guest of our own this time: the shared guest, and another try on the next call.
      }
    }();
    try {
      await starting;
    } finally {
      if (identical(_guestStarting, starting)) _guestStarting = null;
    }
  }

  void close() => _http.close();

  // ---------------------------------------------------------------- core

  Uri uri(String path, [Map<String, String>? query]) =>
      Uri.parse('$baseUrl$path').replace(queryParameters: (query == null || query.isEmpty) ? null : query);

  /// Makes a media URL from the API playable on this device.
  ///
  /// Relative paths are resolved against [baseUrl]. The server builds absolute
  /// URLs from its own idea of its host (e.g. `http://localhost:8787/...`),
  /// which the Android emulator can't reach, so loopback hosts are rewritten
  /// to the host this client talks to.
  String resolveMediaUrl(String url) {
    final base = Uri.parse(baseUrl);
    final u = Uri.tryParse(url);
    if (u == null) return url;
    if (!u.hasScheme) return base.resolveUri(u).toString();
    const loopback = {'localhost', '127.0.0.1', '0.0.0.0', '::1'};
    if (loopback.contains(u.host) && u.host != base.host) {
      return u.replace(scheme: base.scheme, host: base.host, port: base.port).toString();
    }
    return url;
  }

  Future<dynamic> _send(
    String method,
    String path, {
    Object? body,
    Map<String, String>? query,
    Duration? timeout,
    ({Uint8List bytes, String contentType})? raw,
    Map<String, String>? headers,
    bool session = true,
  }) async {
    if (session) await _ensureSession();
    final req = http.Request(method, uri(path, query));
    req.headers['Accept'] = 'application/json';
    if (headers != null) req.headers.addAll(headers);
    final token = session ? _token : null;
    if (token != null) req.headers['Authorization'] = 'Bearer $token';
    if (raw != null) {
      // Set bodyBytes first: it would otherwise add `; charset=…` to the type.
      req.bodyBytes = raw.bytes;
      req.headers['Content-Type'] = raw.contentType;
    } else if (body != null) {
      req.headers['Content-Type'] = 'application/json';
      req.body = jsonEncode(body);
    }

    http.Response res;
    try {
      final streamed = await _http.send(req).timeout(timeout ?? this.timeout);
      res = await http.Response.fromStream(streamed).timeout(timeout ?? this.timeout);
    } on TimeoutException {
      throw const ApiException.unreachable(code: ApiException.timeoutError);
    } on ApiException {
      rethrow;
    } catch (_) {
      // http.ClientException (socket, DNS, CORS on web), handshake errors, …
      throw const ApiException.unreachable();
    }

    final text = utf8.decode(res.bodyBytes, allowMalformed: true);
    if (res.statusCode >= 200 && res.statusCode < 300) {
      if (res.statusCode == 204 || text.trim().isEmpty) return null;
      try {
        return jsonDecode(text);
      } catch (_) {
        throw ApiException(
          code: ApiException.badResponse,
          message: 'The server sent something unexpected. Please try again.',
          status: res.statusCode,
        );
      }
    }
    final err = parseError(res.statusCode, text, res.headers['retry-after']);
    if (err.isUnauthorized && token != null && !_wrongAnswer.contains(err.code)) {
      // The stored session is no longer valid: continue as this device's guest (a new one if that was it).
      if (token == _guestToken) await _setGuestToken(null);
      if (_token == token) await setToken(null);
      onSessionExpired?.call();
    }
    throw err;
  }

  /// 401s that mean a wrong password or code, not that the stored session ended.
  static const _wrongAnswer = {'invalid_credentials', 'code_invalid'};

  /// Builds an [ApiException] from an error response body.
  static ApiException parseError(int status, String body, [String? retryAfter]) {
    String? code;
    String? message;
    Object? details;
    try {
      final j = jsonDecode(body);
      final e = j is Map ? j['error'] : null;
      if (e is Map) {
        code = e['code'] as String?;
        message = e['message'] as String?;
        details = e['details'];
      }
    } catch (_) {}
    final secs = int.tryParse(retryAfter ?? '');
    return ApiException(
      code: code ?? 'http_$status',
      message: message ?? _fallbackMessage(status),
      status: status,
      details: details,
      retryAfter: secs == null ? null : Duration(seconds: secs),
    );
  }

  static String _fallbackMessage(int status) => switch (status) {
    401 => 'Please sign in again.',
    404 => 'Not found.',
    >= 500 => 'The Melody server had a problem. Please try again.',
    _ => 'Something went wrong (HTTP $status).',
  };

  T _parse<T>(dynamic json, T Function(dynamic j) parse) {
    try {
      return parse(json);
    } catch (_) {
      throw const ApiException(
        code: ApiException.badResponse,
        message: 'The server sent something unexpected. Please try again.',
      );
    }
  }

  static Map<String, dynamic> _map(dynamic j) => j as Map<String, dynamic>;
  static List<T> _list<T>(dynamic j, T Function(Map<String, dynamic>) f) =>
      (j as List).map((e) => f(e as Map<String, dynamic>)).toList();

  // ---------------------------------------------------------------- health

  Future<bool> health() async {
    final j = await _send('GET', '/health', timeout: const Duration(seconds: 5));
    return j is Map && j['ok'] == true;
  }

  // ---------------------------------------------------------------- auth

  Future<AuthResult> signup({required String email, required String password, String? displayName}) async {
    await _ensureSession();
    final sentAs = _token;
    final j = await _send('POST', '/api/auth/signup', body: {
      'email': email,
      'password': password,
      if (displayName != null && displayName.trim().isNotEmpty) 'displayName': displayName.trim(),
    });
    final r = _parse(j, (j) => AuthResult.fromJson(_map(j)));
    // Sent with this device's guest token, the guest became the account (keeping what it made):
    // that guest session is gone, and the next sign-out starts a new guest.
    if (_guestToken != null && sentAs == _guestToken) await _setGuestToken(null);
    await setToken(r.token);
    return r;
  }

  Future<AuthResult> login({required String email, required String password}) async {
    final j = await _send('POST', '/api/auth/login', body: {'email': email, 'password': password});
    final r = _parse(j, (j) => AuthResult.fromJson(_map(j)));
    await setToken(r.token);
    return r;
  }

  /// `GET /api/auth/methods`: the ways in this server offers.
  Future<AuthMethods> authMethods() async => _parse(
    await _send('GET', '/api/auth/methods', session: false, timeout: const Duration(seconds: 8)),
    (j) => AuthMethods.fromJson(_map(j)),
  );

  /// `POST /api/auth/email/start`: emails a 6-digit sign-in code.
  /// 404 `email_code_off`, 429 `too_many_requests`, 502 `email_not_sent`.
  Future<EmailCodeSent> startEmailCode(String email) async => _parse(
    await _send('POST', '/api/auth/email/start', body: {'email': email.trim()}, session: false),
    (j) => EmailCodeSent.fromJson(_map(j)),
  );

  /// `POST /api/auth/email/verify`: signs in to the account with this email, or makes one
  /// ([AuthResult.created]). 401 `code_invalid` for a wrong or expired code.
  Future<AuthResult> verifyEmailCode(String email, String code, {String? displayName}) async {
    await _ensureSession();
    final sentAs = _token;
    final j = await _send('POST', '/api/auth/email/verify', body: {
      'email': email.trim(),
      'code': code.trim(),
      if (displayName != null && displayName.trim().isNotEmpty) 'displayName': displayName.trim(),
    });
    final r = _parse(j, (j) => AuthResult.fromJson(_map(j)));
    // A new account made with this device's guest token is that guest (as with signup): the guest
    // session is gone. Signing in to an existing account keeps the guest for the next sign-out (as login).
    if (r.created && _guestToken != null && sentAs == _guestToken) await _setGuestToken(null);
    await setToken(r.token);
    return r;
  }

  /// Ends the account's session on the server (best effort) and goes back to this device's guest.
  Future<void> logout() async {
    try {
      if (hasToken) await _send('POST', '/api/auth/logout');
    } on ApiException {
      // Signing out locally is what matters.
    } finally {
      await setToken(_guestToken);
    }
  }

  Future<MeResponse> me() async => _parse(await _send('GET', '/api/me'), (j) => MeResponse.fromJson(_map(j)));

  // ---------------------------------------------------------------- songs

  Future<List<Song>> listSongs({SongArchiveFilter archived = SongArchiveFilter.exclude}) async => _parse(
    await _send('GET', '/api/songs', query: archived == SongArchiveFilter.exclude ? null : {'archived': archived.name}),
    (j) => _list(j, Song.fromJson),
  );

  /// `GET /api/songs?archived=only`. Keeps only songs marked `archived`, so an
  /// older server (which ignores the filter) gives an empty list.
  Future<List<Song>> archivedSongs() async => _parse(
    await _send('GET', '/api/songs', query: {'archived': SongArchiveFilter.only.name}),
    (j) => [
      for (final s in j as List)
        if (s is Map<String, dynamic> && s['archived'] == true) Song.fromJson(s),
    ],
  );

  /// `PUT /api/songs/:id/archive`: hides the song from the library (or brings it back).
  Future<Song> archiveSong(String id, {bool archived = true}) async => _parse(
    await _send('PUT', '/api/songs/${Uri.encodeComponent(id)}/archive', body: {'archived': archived}),
    (j) => Song.fromJson(_map(j)),
  );

  /// `PUT /api/songs/:id/parts`: who sings each line of a song from search,
  /// one entry per line in line order. Returns the saved song (now verified).
  /// 403 `sign_in_required` for the old shared guest.
  Future<Song> setSongParts(String songId, List<Part> parts) async => _parse(
    await _send('PUT', '/api/songs/${Uri.encodeComponent(songId)}/parts', body: {
      'parts': [for (final p in parts) p.toJson()],
    }),
    (j) => Song.fromJson(_map(j)),
  );

  /// The song's saved picture design (`picture` on the song), or null when
  /// there is none (or the server is older and doesn't keep one).
  Future<Map<String, dynamic>?> songPicture(String id) async {
    final j = await _send('GET', '/api/songs/${Uri.encodeComponent(id)}');
    final p = j is Map ? j['picture'] : null;
    return p is Map ? p.cast<String, dynamic>() : null;
  }

  /// `PUT /api/songs/:id/picture`: saves the picture's design (never the photo; at most 16 KB).
  Future<Song> saveSongPicture(String id, Map<String, dynamic>? picture) async => _parse(
    await _send('PUT', '/api/songs/${Uri.encodeComponent(id)}/picture', body: {'picture': picture}),
    (j) => Song.fromJson(_map(j)),
  );

  // ---------------------------------------------------------------- history

  /// How many generations one `GET /api/history` page holds.
  static const historyPageSize = 100;

  /// `GET /api/history`: generations, newest first. [kind] is `'lyrics'` or
  /// `'shayari'` (null: both); [before] is the last `createdAt` seen, for the
  /// next page. 403 `sign_in_required` for the shared guest.
  Future<List<Generation>> history({String? kind, SongArchiveFilter archived = SongArchiveFilter.exclude, String? before}) async =>
      _parse(
        await _send(
          'GET',
          '/api/history',
          query: {
            'kind': ?kind,
            if (archived != SongArchiveFilter.exclude) 'archived': archived.name,
            'before': ?before,
          },
        ),
        (j) {
          final list = j is Map ? j['generations'] : j;
          return _list(list, Generation.fromJson);
        },
      );

  /// `PUT /api/history/:id/archive`.
  Future<void> archiveGeneration(String id, {bool archived = true}) =>
      _send('PUT', '/api/history/${Uri.encodeComponent(id)}/archive', body: {'archived': archived});

  /// `GET /api/style-samples`: short sung samples to listen to while choosing
  /// a style. Styles and moods this app doesn't know are left out.
  Future<StyleSamples> styleSamples() async => _parse(await _send('GET', '/api/style-samples'), (j) {
    final genres = Genre.values.asNameMap();
    final moods = Mood.values.asNameMap();
    return {
      for (final g in _map(_map(j)['samples']).entries)
        ?genres[g.key]: {
          for (final m in _map(g.value).entries) ?moods[m.key]: resolveMediaUrl(m.value as String),
        },
    };
  });


  Future<Song> getSong(String id) async =>
      _parse(await _send('GET', '/api/songs/${Uri.encodeComponent(id)}'), (j) => Song.fromJson(_map(j)));

  /// `POST /api/songs/draft` → a `draft` song with lyrics and parts.
  ///
  /// Sent with an `Idempotency-Key` header so a retry can't create (or, with
  /// billing on, pay for) a second song: pass the same [idempotencyKey] when the
  /// user retries the same request. A dropped connection is retried once here
  /// with the same key. 402 becomes an [ApiException.outOfCredits] error whose
  /// `details` is the current [BillingInfo].
  Future<Song> draftSong(CreateSongInput input, {VoiceProfile? voiceProfile, String? idempotencyKey}) async {
    final key = idempotencyKey ?? newIdempotencyKey();
    Future<dynamic> send() => _send(
      'POST',
      '/api/songs/draft',
      body: {...input.toJson(), if (voiceProfile != null) 'voiceProfile': voiceProfile.toJson()},
      headers: {'Idempotency-Key': key},
      timeout: aiTimeout,
    );
    dynamic j;
    try {
      try {
        j = await send();
      } on ApiException catch (e) {
        // No answer at all: safe to send again with the same key.
        if (e.code != ApiException.networkError) rethrow;
        j = await send();
      }
    } on ApiException catch (e) {
      if (e.status == 402 || e.isOutOfCredits) throw outOfCreditsError(e.details);
      rethrow;
    }
    return _parse(j, (j) => Song.fromJson(_map(j)));
  }

  /// The error for a 402 `out_of_credits`, with a message that doesn't promise
  /// an upgrade the app can't sell yet.
  static ApiException outOfCreditsError(Object? details) {
    final billing = BillingInfo.tryParse(details);
    final reset = billing?.creditsResetAt;
    return ApiException(
      code: ApiException.outOfCredits,
      message: "You've used today's free songs. "
          '${reset != null ? 'New ones arrive ${formatResetTime(reset)}.' : 'New ones arrive tomorrow.'}',
      status: 402,
      details: details,
    );
  }

  /// `PUT /api/songs/:id`. Sends the editable fields; the server re-times the
  /// lines and returns the saved song (back to `draft` if lyrics changed).
  Future<Song> updateSong(Song song) async {
    final j = await _send('PUT', '/api/songs/${Uri.encodeComponent(song.id)}', body: songPatch(song));
    return _parse(j, (j) => Song.fromJson(_map(j)));
  }

  /// The body sent by [updateSong].
  static Map<String, dynamic> songPatch(Song song) => {
    'title': song.title,
    'key': song.key,
    'lines': [
      for (final l in song.lines) {'section': l.section.toJson(), 'text': l.text, 'part': l.part.toJson()},
    ],
  };

  /// Rewrites the first block of [section] (keeps its part pattern).
  Future<Song> regenerateSection(String songId, SectionKind section, {String? instruction}) async {
    final j = await _send(
      'POST',
      '/api/songs/${Uri.encodeComponent(songId)}/regenerate-section',
      body: {'section': section.toJson(), if (instruction != null && instruction.trim().isNotEmpty) 'instruction': instruction.trim()},
      timeout: aiTimeout,
    );
    return _parse(j, (j) => Song.fromJson(_map(j)));
  }

  Future<void> deleteSong(String id) => _send('DELETE', '/api/songs/${Uri.encodeComponent(id)}');

  /// `POST /api/songs/suggest`: [count] (4 or 5) different lyric takes on
  /// [thoughts]. Free: only creating the song costs a credit.
  Future<List<SongLyrics>> suggestLyrics({
    required String thoughts,
    required Mood mood,
    required Genre genre,
    required Language language,
    required bool isDuet,
    int count = 4,
  }) async {
    final j = await _send(
      'POST',
      '/api/songs/suggest',
      body: {
        'thoughts': thoughts,
        'mood': mood.toJson(),
        'genre': genre.toJson(),
        'language': language.toJson(),
        'isDuet': isDuet,
        'count': count.clamp(4, 5),
      },
      timeout: aiTimeout,
    );
    return _parse(j, (j) => _list(_map(j)['suggestions'], SongLyrics.fromJson));
  }

  // ---------------------------------------------------------------- catalog

  /// `GET /api/catalog/search?q=`: existing songs (Bollywood first). [query]
  /// must have at least 2 characters. 503 `catalog_unavailable` when the
  /// server has no catalog.
  Future<List<CatalogHit>> searchCatalog(String query) async => _parse(
    await _send('GET', '/api/catalog/search', query: {'q': query.trim()}, timeout: const Duration(seconds: 30)),
    (j) => _list(j, CatalogHit.fromJson),
  );

  /// `POST /api/catalog/songs`: imports a search hit for karaoke. The song is
  /// `generating` until the job ([CatalogImportResult.jobId]) is done.
  Future<CatalogImportResult> importCatalogSong(String videoId) async => _parse(
    await _send('POST', '/api/catalog/songs', body: {'videoId': videoId}),
    (j) => CatalogImportResult.fromJson(_map(j)),
  );

  // ---------------------------------------------------------------- generation

  Future<GenerateStart> generate(String songId) async => _parse(
    await _send('POST', '/api/songs/${Uri.encodeComponent(songId)}/generate'),
    (j) => GenerateStart.fromJson(_map(j)),
  );

  /// The song's generated stems at another key / speed. The server renders a
  /// combination the first time it is asked for (~20 s for a long song).
  Future<SongAudio> audioVariant(String songId, {required int transpose, required double tempo}) async {
    final j = await _send(
      'POST',
      '/api/songs/${Uri.encodeComponent(songId)}/audio/variant',
      body: {'transpose': transpose, 'tempo': (tempo * 100).round() / 100},
      timeout: const Duration(seconds: 150),
    );
    return _parse(j, (j) => SongAudio.fromJson(_map(_map(j)['audio'])));
  }

  Future<JobView> getJob(String jobId) async =>
      _parse(await _send('GET', '/api/jobs/${Uri.encodeComponent(jobId)}'), (j) => JobView.fromJson(_map(j)));

  /// Polls `GET /api/jobs/:id` every [interval] and emits each view until the
  /// job is `done` or `failed`. Brief network blips are retried
  /// ([maxNetworkErrors] in a row) before the stream errors.
  Stream<JobView> watchJob(
    String jobId, {
    Duration interval = const Duration(seconds: 1),
    int maxNetworkErrors = 5,
  }) async* {
    var errors = 0;
    while (true) {
      JobView? view;
      try {
        view = await getJob(jobId);
        errors = 0;
      } on ApiException catch (e) {
        if (!e.isUnreachable || ++errors > maxNetworkErrors) rethrow;
      }
      if (view != null) {
        yield view;
        if (view.status.finished) return;
      }
      await Future<void>.delayed(interval);
    }
  }

  // ---------------------------------------------------------------- voice

  Future<VoiceAnalysis> analyzeVoice(List<PitchSample> samples) async {
    final j = await _send('POST', '/api/voice/analyze', body: {
      'samples': [for (final s in samples) s.toJson()],
    });
    return _parse(j, (j) => VoiceAnalysis.fromJson(_map(j)));
  }

  /// `PUT /api/profile/voice` (userId/updatedAt are set by the server).
  Future<VoiceProfile> saveVoiceProfile(VoiceProfile profile) async {
    final body = profile.toJson()
      ..remove('userId')
      ..remove('updatedAt');
    final j = await _send('PUT', '/api/profile/voice', body: body);
    return _parse(j, (j) => VoiceProfile.fromJson(_map(j)));
  }

  Future<void> deleteVoiceProfile() => _send('DELETE', '/api/profile/voice');

  /// `PUT /api/profile/voice/consent-audio` with the voice test's consent-phrase
  /// recording as the raw body ([contentType] is its audio mime type, e.g.
  /// `audio/wav`). Returns the stored profile with its new `consentAudioUrl`.
  /// Same types and `MAX_AUDIO_MB` limit as take audio (415 / 413), and 409
  /// `no_voice_profile` until the profile has been saved.
  Future<VoiceProfile> uploadConsentAudio(Uint8List audio, {required String contentType}) async => _parse(
    await _send(
      'PUT',
      '/api/profile/voice/consent-audio',
      raw: (bytes: audio, contentType: contentType),
      timeout: uploadTimeout,
    ),
    (j) => VoiceProfile.fromJson(_map(j)),
  );

  // ---------------------------------------------------------------- takes

  /// Scores and stores a take. [samples] are on the song timeline (ms from
  /// song start, before tempo changes).
  Future<Take> createTake({
    required String songId,
    required SingChoice choice,
    required int transpose,
    required List<PitchSample> samples,
    int? durationMs,
    VoiceProfile? voiceProfile,
  }) async {
    final j = await _send(
      'POST',
      '/api/takes',
      body: {
        'songId': songId,
        'choice': choice.toJson(),
        'transpose': transpose,
        'samples': [for (final s in samples) s.toJson()],
        'durationMs': ?durationMs,
        if (voiceProfile != null) 'voiceProfile': voiceProfile.toJson(),
      },
      timeout: aiTimeout,
    );
    return _parse(j, (j) => Take.fromJson(_map(j)));
  }

  Future<List<Take>> listTakes({String? songId}) async => _parse(
    await _send('GET', '/api/takes', query: {'songId': ?songId}),
    (j) => _list(j, Take.fromJson),
  );

  Future<Take> getTake(String id) async =>
      _parse(await _send('GET', '/api/takes/${Uri.encodeComponent(id)}'), (j) => Take.fromJson(_map(j)));

  /// `PUT /api/takes/:id/audio` with the raw recording as the body
  /// ([contentType] is its audio mime type, e.g. `audio/wav`). Returns the take
  /// with its new `audioUrl`. The server accepts webm/ogg/opus/m4a/aac/mp3/wav/
  /// flac up to `MAX_AUDIO_MB` (20 MB by default): 415 / 413 otherwise.
  Future<Take> uploadTakeAudio(String id, Uint8List audio, {required String contentType}) async => _parse(
    await _send(
      'PUT',
      '/api/takes/${Uri.encodeComponent(id)}/audio',
      raw: (bytes: audio, contentType: contentType),
      timeout: uploadTimeout,
    ),
    (j) => Take.fromJson(_map(j)),
  );

  // ---------------------------------------------------------------- coach + progress

  Future<List<ProgressPoint>> progress({int days = 14}) async => _parse(
    await _send('GET', '/api/progress', query: {'days': '$days'}),
    (j) => _list(j, ProgressPoint.fromJson),
  );

  /// Today's plan. Throws `409 no_voice_profile` before the voice test.
  Future<List<Exercise>> coachPlan({bool refresh = false}) async => _parse(
    await _send('GET', '/api/coach/plan', query: {if (refresh) 'refresh': '1'}, timeout: aiTimeout),
    (j) => _list(j, Exercise.fromJson),
  );

  /// Older stateless plan endpoint (`POST /api/coach/plan`), used when the
  /// server does not have `GET /api/coach/plan` yet.
  Future<List<Exercise>> buildCoachPlan(VoiceProfile profile, List<Take> recentTakes) async => _parse(
    await _send(
      'POST',
      '/api/coach/plan',
      body: {
        'profile': profile.toJson(),
        'recentTakes': [for (final t in recentTakes.take(50)) t.toJson()],
      },
      timeout: aiTimeout,
    ),
    (j) => _list(j, Exercise.fromJson),
  );

  Future<Exercise> setExerciseDone(String id, bool done) async => _parse(
    await _send('PATCH', '/api/exercises/${Uri.encodeComponent(id)}', body: {'done': done}),
    (j) => Exercise.fromJson(_map(j)),
  );

  // ---------------------------------------------------------------- billing

  Future<BillingInfo> billing() async =>
      _parse(await _send('GET', '/api/billing'), (j) => BillingInfo.fromJson(_map(j)));

  // ---------------------------------------------------------------- speech

  /// Speech (raw audio body) to text, in the language that was spoken.
  /// Nothing is stored. 503 when the server has no transcriber.
  Future<String> transcribe(Uint8List audio, {required String contentType}) async => _parse(
    await _send('POST', '/api/transcribe', raw: (bytes: audio, contentType: contentType), timeout: aiTimeout),
    (j) => (_map(j)['text'] as String?)?.trim() ?? '',
  );

  // ---------------------------------------------------------------- ideas
  // Signed-in users only: 403 `sign_in_required` for guests.

  Future<List<Idea>> listIdeas() async => _parse(await _send('GET', '/api/ideas'), (j) => _list(j, Idea.fromJson));

  /// 409 `idea_changed` when the server has another version than [baseUpdatedAt].
  Future<Idea> saveIdea(
    String id, {
    required Map<String, dynamic> form,
    required String? songId,
    required String createdAt,
    required String updatedAt,
    required String? baseUpdatedAt,
  }) async => _parse(
    await _send(
      'PUT',
      '/api/ideas/${Uri.encodeComponent(id)}',
      body: {
        'form': form,
        'songId': songId,
        'createdAt': createdAt,
        'updatedAt': updatedAt,
        'baseUpdatedAt': baseUpdatedAt,
      },
    ),
    (j) => Idea.fromJson(_map(j)),
  );

  Future<void> deleteIdea(String id) => _send('DELETE', '/api/ideas/${Uri.encodeComponent(id)}');

  // ---------------------------------------------------------------- tools
  // Runs work in the background: poll [getToolRun] or use [watchToolRun].

  static String _outputPath(String runId, String output) =>
      '/api/tools/runs/${Uri.encodeComponent(runId)}/outputs/${Uri.encodeComponent(output)}';

  Future<ToolsInfo> toolsInfo() async =>
      _parse(await _send('GET', '/api/tools'), (j) => ToolsInfo.fromJson(_map(j), resolveMediaUrl));

  /// A recording to work on (raw audio body). 403 `sign_in_required` for guests.
  Future<ToolUpload> uploadToolAudio(Uint8List audio, {required String name, required String contentType}) async =>
      _parse(
        await _send(
          'POST',
          '/api/tools/uploads',
          query: {'name': name},
          raw: (bytes: audio, contentType: contentType),
          timeout: const Duration(minutes: 6),
        ),
        (j) => ToolUpload.fromJson(_map(j)),
      );

  Future<List<ToolRun>> listToolRuns() async => _parse(
    await _send('GET', '/api/tools/runs'),
    (j) => _list(_map(j)['runs'], ToolRun.fromJson),
  );

  Future<ToolRun> getToolRun(String id) async =>
      _parse(await _send('GET', '/api/tools/runs/${Uri.encodeComponent(id)}'), (j) => ToolRun.fromJson(_map(j)));

  Future<ToolRun> startTool(ToolId tool, ToolSource source, Map<String, dynamic> params) async => _parse(
    await _send('POST', '/api/tools/runs', body: {'tool': tool.name, 'source': source.toJson(), 'params': params}),
    (j) => ToolRun.fromJson(_map(j)),
  );

  Future<void> deleteToolRun(String id) => _send('DELETE', '/api/tools/runs/${Uri.encodeComponent(id)}');

  /// Polls a run every [interval] and emits it until it is done or failed.
  Stream<ToolRun> watchToolRun(
    String id, {
    Duration interval = const Duration(milliseconds: 1500),
    int maxNetworkErrors = 5,
  }) async* {
    var errors = 0;
    while (true) {
      ToolRun? run;
      try {
        run = await getToolRun(id);
        errors = 0;
      } on ApiException catch (e) {
        if (!e.isUnreachable || ++errors > maxNetworkErrors) rethrow;
      }
      if (run != null) {
        yield run;
        if (run.status.finished) return;
      }
      await Future<void>.delayed(interval);
    }
  }

  /// A result as a file; without a [format], as it is stored.
  Future<Uint8List> downloadToolOutput(String runId, String output, {AudioFormat? format}) => getBytes(
    '${_outputPath(runId, output)}/download',
    query: format == null ? null : {'format': format.name},
  );

  Future<MidiData> getToolNotes(String runId, String output) async =>
      _parse(await _send('GET', '${_outputPath(runId, output)}/notes'), (j) => MidiData.fromJson(_map(j)));

  Future<ToolRun> saveToolNotes(String runId, String output, MidiData data) async => _parse(
    await _send('PUT', '${_outputPath(runId, output)}/notes', body: data.toJson()),
    (j) => ToolRun.fromJson(_map(j)),
  );

  /// Raw bytes of an authenticated GET (downloads). Errors as [_send].
  Future<Uint8List> getBytes(String path, {Map<String, String>? query}) async {
    await _ensureSession();
    final req = http.Request('GET', uri(path, query));
    final token = _token;
    if (token != null) req.headers['Authorization'] = 'Bearer $token';
    http.Response res;
    try {
      final streamed = await _http.send(req).timeout(uploadTimeout);
      res = await http.Response.fromStream(streamed).timeout(uploadTimeout);
    } on TimeoutException {
      throw const ApiException.unreachable(code: ApiException.timeoutError);
    } catch (_) {
      throw const ApiException.unreachable();
    }
    if (res.statusCode >= 200 && res.statusCode < 300) return res.bodyBytes;
    throw parseError(res.statusCode, utf8.decode(res.bodyBytes, allowMalformed: true), res.headers['retry-after']);
  }
}

final _rng = Random.secure();

/// A random UUID v4 for the `Idempotency-Key` header.
String newIdempotencyKey() {
  final b = List<int>.generate(16, (_) => _rng.nextInt(256));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  final h = b.map((x) => x.toRadixString(16).padLeft(2, '0')).join();
  return '${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-${h.substring(16, 20)}-${h.substring(20)}';
}
