import 'package:flutter/material.dart';

import '../../core/core.dart';
import '../theme.dart';
import 'common.dart';

/// Semitones between the male and female versions of a solo song made in
/// SongMate: a male original is sung by a woman 5 semitones up, a female
/// original by a man 5 semitones down.
const genderShiftSemitones = 5;

/// One way to sing a catalog song: what the studio gets as `choice` and
/// `transpose`.
class SingVersion {
  const SingVersion({
    required this.label,
    required this.caption,
    required this.choice,
    required this.transpose,
    required this.voice,
    this.original = false,
  });

  final String label;
  final String caption;
  final SingChoice choice;

  /// Semitones from the original key (0 = as recorded).
  final int transpose;

  /// Whose voice this version suits (colour and icon).
  final Part voice;

  /// The song as it was recorded.
  final bool original;

  @override
  String toString() => 'SingVersion($label, $choice, $transpose)';
}

/// Who sings a solo catalog song: as checked at import
/// (`catalog.voices.kind`, when male or female), else the majority of its
/// male / female lines (the server marks lines from the vocal pitch), else
/// whichever vocal track exists. Male when nothing tells.
Part soloSingerOf(Song song) {
  final kind = song.catalog?.voices?.kind;
  if (kind == VoiceKind.male) return Part.male;
  if (kind == VoiceKind.female) return Part.female;
  var male = 0, female = 0;
  for (final l in song.lines) {
    if (l.part == Part.male) male++;
    if (l.part == Part.female) female++;
  }
  if (male != female) return male > female ? Part.male : Part.female;
  final a = song.audio;
  if (a != null && a.femaleVocal != null && a.maleVocal == null) return Part.female;
  return Part.male;
}

/// The versions offered for [song]. A duet: the male part, the female part or
/// both, in the original key. A solo from search: only its singer's version,
/// as recorded (a song with only a male part offers no female part; the studio
/// can still change the key). A solo made in SongMate: the original first,
/// then the other voice's version transposed by [genderShiftSemitones] (up
/// for a woman singing a male original, down for a man singing a female one).
List<SingVersion> singVersionsFor(Song song) {
  if (song.isDuet) {
    return const [
      SingVersion(
        label: 'Male part',
        caption: 'You sing his lines, the original voice sings hers',
        choice: SingChoice.male,
        transpose: 0,
        voice: Part.male,
        original: true,
      ),
      SingVersion(
        label: 'Female part',
        caption: 'You sing her lines, the original voice sings his',
        choice: SingChoice.female,
        transpose: 0,
        voice: Part.female,
        original: true,
      ),
      SingVersion(
        label: 'Both parts',
        caption: 'You sing every line',
        choice: SingChoice.both,
        transpose: 0,
        voice: Part.both,
        original: true,
      ),
    ];
  }
  final singer = soloSingerOf(song);
  final male = singer == Part.male;
  final originalVersion = SingVersion(
    label: male ? 'Male version' : 'Female version',
    caption: 'Original key, as ${male ? 'he' : 'she'} sings it',
    choice: SingChoice.solo,
    transpose: 0,
    voice: singer,
    original: true,
  );
  if (song.source == SongSource.catalog) return [originalVersion];
  const shift = genderShiftSemitones;
  final otherVersion = SingVersion(
    label: male ? 'Female version' : 'Male version',
    caption: male ? '$shift semitones higher, for a female voice' : '$shift semitones lower, for a male voice',
    choice: SingChoice.solo,
    transpose: male ? shift : -shift,
    voice: male ? Part.female : Part.male,
  );
  return [originalVersion, otherVersion];
}

/// The version to pre-select: the one for the user's voice type when the
/// voice test has been taken and the song offers it, else the first (the
/// solo's only version, or the male part of a duet).
SingVersion defaultVersionFor(Song song, VoiceProfile? profile) {
  final versions = singVersionsFor(song);
  if (profile == null) return versions.first;
  final mine = switch (profile.voiceType) {
    VoiceType.bass || VoiceType.baritone || VoiceType.tenor => Part.male,
    VoiceType.alto || VoiceType.mezzo || VoiceType.soprano => Part.female,
  };
  return versions.firstWhere((v) => v.voice == mine, orElse: () => versions.first);
}

/// What you and the song sing, worded for a song made in SongMate (the
/// partner is SongMate's voice, not an original singer).
String songMateVersionCaption(SingVersion v) => switch (v.choice) {
  SingChoice.male => 'You sing his lines, your partner sings hers',
  SingChoice.female => 'You sing her lines, your partner sings his',
  SingChoice.both => 'You sing every line',
  SingChoice.solo => v.original ? 'Original key' : v.caption,
};

/// A list of [SingVersion] cards; the selected one has an accent border.
class VersionPicker extends StatelessWidget {
  const VersionPicker({
    super.key,
    required this.versions,
    required this.selected,
    required this.onChanged,
    this.captionOf,
  });

  final List<SingVersion> versions;
  final SingVersion selected;
  final ValueChanged<SingVersion> onChanged;

  /// The line under each label; defaults to [SingVersion.caption].
  final String Function(SingVersion)? captionOf;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final v in versions)
          Padding(
            padding: const EdgeInsets.only(bottom: AppSpacing.sm),
            child: _VersionCard(
              version: v,
              caption: captionOf?.call(v) ?? v.caption,
              selected: v.choice == selected.choice && v.transpose == selected.transpose,
              onTap: () => onChanged(v),
            ),
          ),
      ],
    );
  }
}

class _VersionCard extends StatelessWidget {
  const _VersionCard({required this.version, required this.caption, required this.selected, required this.onTap});

  final SingVersion version;
  final String caption;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final tone = c.part(version.voice);
    return Semantics(
      button: true,
      selected: selected,
      child: AppCard(
        onTap: onTap,
        padding: const EdgeInsets.symmetric(horizontal: AppSpacing.lg, vertical: AppSpacing.md + 2),
        borderColor: selected ? c.accent : null,
        color: selected ? c.tint(c.accent, 6) : null,
        child: Row(
          children: [
            Container(
              width: 40,
              height: 40,
              alignment: Alignment.center,
              decoration: BoxDecoration(color: c.tint(tone, 14), shape: BoxShape.circle),
              child: Icon(
                version.voice == Part.both ? Icons.people_alt_rounded : Icons.person_rounded,
                size: 20,
                color: tone,
              ),
            ),
            const SizedBox(width: AppSpacing.md),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Flexible(child: Text(version.label, style: context.text.titleMedium)),
                      if (version.original && version.choice == SingChoice.solo) ...[
                        const SizedBox(width: AppSpacing.sm),
                        AppBadge('Original', color: c.success),
                      ],
                    ],
                  ),
                  const SizedBox(height: 2),
                  Text(caption, style: context.text.bodySmall?.copyWith(color: c.textMuted)),
                ],
              ),
            ),
            const SizedBox(width: AppSpacing.sm),
            AnimatedSwitcher(
              duration: const Duration(milliseconds: 150),
              child: Icon(
                selected ? Icons.check_circle_rounded : Icons.radio_button_unchecked_rounded,
                key: ValueKey(selected),
                color: selected ? c.accent : c.borderStrong,
                size: 22,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
