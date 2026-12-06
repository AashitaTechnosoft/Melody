import 'package:flutter/material.dart';

import '../../state/sing_sync.dart';
import '../theme.dart';

/// "Lyrics early / late" for this song and the phone's headphones delay,
/// shown in a sheet over the Sing screen so it can be set while listening.
/// Without [onLyricsOffset] (in Settings) only the headphones delay shows.
class SyncPanel extends StatelessWidget {
  const SyncPanel({
    super.key,
    this.lyricsOffsetMs = 0,
    required this.headphonesMs,
    this.onLyricsOffset,
    required this.onHeadphones,
  });

  /// Positive: the lyrics show later.
  final int lyricsOffsetMs;
  final int headphonesMs;
  final ValueChanged<int>? onLyricsOffset;
  final ValueChanged<int> onHeadphones;

  static String offsetLabel(int ms) => ms == 0
      ? 'On time'
      : ms > 0
      ? '$ms ms later'
      : '${-ms} ms earlier';

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    const step = SingSync.offsetStepMs;
    const max = SingSync.maxOffsetMs;
    const hpStep = SingSync.headphonesStepMs;
    const hpMax = SingSync.maxHeadphonesMs;
    final note = context.text.bodySmall?.copyWith(color: c.textMuted);
    final setOffset = onLyricsOffset;
    return SingleChildScrollView(
      padding: EdgeInsets.fromLTRB(20, 0, 20, 24 + MediaQuery.paddingOf(context).bottom),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(setOffset != null ? 'Sync' : 'Headphones', style: context.text.headlineSmall),
          const SizedBox(height: 4),
          Text(
            setOffset != null
                ? 'Words ahead of the singing, or behind it? Move them here.'
                : 'Bluetooth headphones play late. Set it once and the words wait for the sound.',
            style: note,
          ),
          const SizedBox(height: 20),
          if (setOffset != null) ...[
            _StepRow(
              title: 'Lyrics early / late',
              value: offsetLabel(lyricsOffsetMs),
              minusLabel: 'Earlier',
              plusLabel: 'Later',
              onMinus: lyricsOffsetMs > -max ? () => setOffset(lyricsOffsetMs - step) : null,
              onPlus: lyricsOffsetMs < max ? () => setOffset(lyricsOffsetMs + step) : null,
            ),
            Row(
              children: [
                Expanded(child: Text('Saved for this song', style: note)),
                if (lyricsOffsetMs != 0) TextButton(onPressed: () => setOffset(0), child: const Text('Reset')),
              ],
            ),
            const SizedBox(height: 16),
          ],
          _StepRow(
            title: 'Headphones delay',
            value: headphonesMs == 0 ? 'None' : '$headphonesMs ms',
            minusLabel: 'Less',
            plusLabel: 'More',
            onMinus: headphonesMs > 0 ? () => onHeadphones(headphonesMs - hpStep) : null,
            onPlus: headphonesMs < hpMax ? () => onHeadphones(headphonesMs + hpStep) : null,
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              ChoiceChip(
                label: const Text('Wired or speaker'),
                selected: headphonesMs == 0,
                onSelected: (_) => onHeadphones(0),
              ),
              ChoiceChip(
                label: const Text('Bluetooth ~200 ms'),
                selected: headphonesMs == SingSync.bluetoothMs,
                onSelected: (_) => onHeadphones(SingSync.bluetoothMs),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Text('Saved on this phone', style: note),
        ],
      ),
    );
  }
}

class _StepRow extends StatelessWidget {
  const _StepRow({
    required this.title,
    required this.value,
    required this.minusLabel,
    required this.plusLabel,
    this.onMinus,
    this.onPlus,
  });

  final String title;
  final String value;
  final String minusLabel;
  final String plusLabel;
  final VoidCallback? onMinus;
  final VoidCallback? onPlus;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 4),
      decoration: BoxDecoration(color: c.card, borderRadius: BorderRadius.circular(AppRadius.md)),
      child: Row(
        children: [
          IconButton(
            tooltip: minusLabel,
            onPressed: onMinus,
            icon: Icon(Icons.remove_rounded, color: onMinus == null ? c.textFaint : c.text),
          ),
          Expanded(
            child: Column(
              children: [
                Text(title, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w500, color: c.textMuted)),
                const SizedBox(height: 2),
                Text(value, style: monoStyle(fontSize: 15, fontWeight: FontWeight.w600, color: c.text)),
              ],
            ),
          ),
          IconButton(
            tooltip: plusLabel,
            onPressed: onPlus,
            icon: Icon(Icons.add_rounded, color: onPlus == null ? c.textFaint : c.text),
          ),
        ],
      ),
    );
  }
}
