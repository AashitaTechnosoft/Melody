import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../api/api_exception.dart';
import '../../core/core.dart';
import '../theme.dart';

/// Pushes [page] with the platform page transition.
Future<T?> pushPage<T>(BuildContext context, Widget page, {bool fullscreen = false}) {
  return Navigator.of(context).push<T>(MaterialPageRoute(builder: (_) => page, fullscreenDialog: fullscreen));
}

/// Replaces the current route with [page].
Future<T?> replacePage<T>(BuildContext context, Widget page) {
  return Navigator.of(context).pushReplacement<T, void>(MaterialPageRoute(builder: (_) => page));
}

/// Screen background: the flat page colour (`bg`). No glows.
class StageBackground extends StatelessWidget {
  const StageBackground({
    super.key,
    required this.child,
    @Deprecated('Ignored: no glows in the redesign. Remove the argument.') this.glow,
    @Deprecated('Ignored: no glows in the redesign. Remove the argument.') this.glow2,
    @Deprecated('Ignored: no glows in the redesign. Remove the argument.') this.intensity = 1,
  });

  final Widget child;
  final Color? glow;
  final Color? glow2;
  final double intensity;

  @override
  Widget build(BuildContext context) => ColoredBox(color: context.colors.bg, child: child);
}

/// Scales down slightly while pressed and fires a light haptic.
class Pressable extends StatefulWidget {
  const Pressable({
    super.key,
    required this.child,
    this.onTap,
    this.onLongPress,
    this.haptic = true,
    this.scale = 0.98,
  });

  final Widget child;
  final VoidCallback? onTap;
  final VoidCallback? onLongPress;
  final bool haptic;
  final double scale;

  @override
  State<Pressable> createState() => _PressableState();
}

class _PressableState extends State<Pressable> {
  bool _down = false;

  @override
  Widget build(BuildContext context) {
    final enabled = widget.onTap != null || widget.onLongPress != null;
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTapDown: enabled ? (_) => setState(() => _down = true) : null,
      onTapCancel: enabled ? () => setState(() => _down = false) : null,
      onTapUp: enabled ? (_) => setState(() => _down = false) : null,
      onTap: widget.onTap == null
          ? null
          : () {
              if (widget.haptic) HapticFeedback.selectionClick();
              widget.onTap!();
            },
      onLongPress: widget.onLongPress,
      child: AnimatedScale(
        scale: _down ? widget.scale : 1,
        duration: const Duration(milliseconds: 100),
        curve: Curves.easeOut,
        child: widget.child,
      ),
    );
  }
}

/// Primary call to action: solid accent, soft 14px radius, no shadow. Use
/// one per screen.
class PrimaryButton extends StatelessWidget {
  const PrimaryButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.icon,
    this.height = 52,
    this.expand = true,
    this.busy = false,
    this.color,
    @Deprecated('Ignored: buttons are flat accent now. Remove the argument.') this.gradient,
  });

  final String label;
  final VoidCallback? onPressed;
  final IconData? icon;
  final double height;
  final bool expand;
  final bool busy;

  /// Fill colour; defaults to the accent. Text uses `accentInk`.
  final Color? color;
  final Gradient? gradient;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final enabled = onPressed != null && !busy;
    final ink = c.accentInk;
    final content = Row(
      mainAxisSize: expand ? MainAxisSize.max : MainAxisSize.min,
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        if (busy)
          SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: ink))
        else if (icon != null)
          Icon(icon, color: ink, size: 19),
        if (busy || icon != null) const SizedBox(width: 8),
        Flexible(
          child: Text(
            label,
            overflow: TextOverflow.ellipsis,
            style: context.text.labelLarge?.copyWith(color: ink, fontWeight: FontWeight.w600, fontSize: 16),
          ),
        ),
      ],
    );
    return Pressable(
      onTap: enabled
          ? () {
              HapticFeedback.lightImpact();
              onPressed!();
            }
          : null,
      haptic: false,
      child: AnimatedOpacity(
        duration: const Duration(milliseconds: 150),
        opacity: enabled ? 1 : 0.4,
        child: Container(
          height: height,
          padding: const EdgeInsets.symmetric(horizontal: 20),
          decoration: BoxDecoration(
            color: color ?? c.accent,
            borderRadius: BorderRadius.circular(height >= 44 ? UiRadius.control : height / 2),
          ),
          child: content,
        ),
      ),
    );
  }
}

/// Old name of [PrimaryButton].
@Deprecated('Renamed: use PrimaryButton.')
typedef GradientButton = PrimaryButton;

/// Secondary button: soft grey fill, no border, 14px radius.
class GhostButton extends StatelessWidget {
  const GhostButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.icon,
    this.height = 52,
    this.expand = true,
    this.color,
  });

  final String label;
  final VoidCallback? onPressed;
  final IconData? icon;
  final double height;
  final bool expand;

  /// Text / icon colour; defaults to the text colour.
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final fg = color ?? c.text;
    return Pressable(
      onTap: onPressed,
      child: AnimatedOpacity(
        duration: const Duration(milliseconds: 150),
        opacity: onPressed == null ? 0.4 : 1,
        child: Container(
          height: height,
          padding: const EdgeInsets.symmetric(horizontal: 18),
          decoration: BoxDecoration(
            color: c.fill,
            borderRadius: BorderRadius.circular(height >= 44 ? UiRadius.control : height / 2),
          ),
          child: Row(
            mainAxisSize: expand ? MainAxisSize.max : MainAxisSize.min,
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              if (icon != null) ...[Icon(icon, color: fg, size: 18), const SizedBox(width: 8)],
              Flexible(
                child: Text(
                  label,
                  overflow: TextOverflow.ellipsis,
                  style: context.text.labelLarge?.copyWith(color: fg, fontWeight: FontWeight.w600, fontSize: 16),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Card: soft grey `card` fill, no border, 18px radius.
class AppCard extends StatelessWidget {
  const AppCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(AppSpacing.lg),
    this.onTap,
    this.color,
    this.borderColor,
    this.radius = UiRadius.card,
    this.shadow = false,
    @Deprecated('Ignored: no gradient cards in the redesign. Use `color` (e.g. context.colors.accentSoft).')
    this.gradient,
    @Deprecated('Ignored: no glows in the redesign. Remove the argument.') this.glow,
  });

  final Widget child;
  final EdgeInsetsGeometry padding;
  final VoidCallback? onTap;

  /// Fill; defaults to `card`.
  final Color? color;

  /// Optional border (none by default).
  final Color? borderColor;
  final double radius;

  /// Adds the tiny web `shadow-card` (1px hairline + 3px drop). Use for
  /// cards that float over other cards, not for ordinary lists.
  final bool shadow;
  final Gradient? gradient;
  final Color? glow;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final box = Container(
      padding: padding,
      decoration: BoxDecoration(
        color: color ?? c.card,
        borderRadius: BorderRadius.circular(radius),
        border: borderColor == null ? null : Border.all(color: borderColor!),
        boxShadow: shadow ? c.softShadow : null,
      ),
      child: child,
    );
    return onTap == null ? box : Pressable(onTap: onTap, scale: 0.99, child: box);
  }
}

/// Page title block (web `PageHeader`): optional eyebrow, a bold tight
/// display title, a muted subtitle, and an optional trailing action.
class PageHeader extends StatelessWidget {
  const PageHeader({super.key, required this.title, this.eyebrow, this.subtitle, this.action});

  final String title;
  final String? eyebrow;
  final String? subtitle;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.xl),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (eyebrow != null) ...[
                  Text(eyebrow!, style: context.text.bodySmall?.copyWith(color: c.textMuted)),
                  const SizedBox(height: 6),
                ],
                Text(title, style: context.text.headlineLarge),
                if (subtitle != null) ...[
                  const SizedBox(height: 6),
                  Text(subtitle!, style: context.text.bodyMedium?.copyWith(color: c.textMuted)),
                ],
              ],
            ),
          ),
          if (action != null) ...[const SizedBox(width: AppSpacing.md), action!],
        ],
      ),
    );
  }
}

/// Section title (web `SectionTitle`): semibold display title, muted
/// subtitle, and an optional accent text action.
class SectionHeader extends StatelessWidget {
  const SectionHeader(this.title, {super.key, this.action, this.onAction, this.subtitle});

  final String title;
  final String? subtitle;
  final String? action;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.md),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: context.text.headlineSmall),
                if (subtitle != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 2),
                    child: Text(subtitle!, style: context.text.bodySmall?.copyWith(color: c.textMuted)),
                  ),
              ],
            ),
          ),
          if (action != null)
            TextButton(
              onPressed: onAction,
              style: TextButton.styleFrom(
                foregroundColor: c.accent,
                padding: const EdgeInsets.symmetric(horizontal: 8),
                minimumSize: const Size(0, 32),
              ),
              child: Text(action!),
            ),
        ],
      ),
    );
  }
}

/// Formerly gradient-filled text; now plain text in the accent colour.
@Deprecated('No gradient text in the redesign: use Text with context.colors.accent (or plain text colour).')
class GradientText extends StatelessWidget {
  const GradientText(this.text, {super.key, this.style, this.gradient, this.textAlign});

  final String text;
  final TextStyle? style;
  final Gradient? gradient;
  final TextAlign? textAlign;

  @override
  Widget build(BuildContext context) => Text(
    text,
    style: (style ?? const TextStyle()).copyWith(color: context.colors.accent),
    textAlign: textAlign,
  );
}

/// The part a [PartTag] tap moves to: male → female → both → male.
Part nextPart(Part p) => switch (p) {
  Part.male => Part.female,
  Part.female => Part.both,
  Part.both => Part.male,
};

/// Quiet outlined tag: a part-coloured dot plus the part name (web
/// `PartTag`). Tap to cycle (see [nextPart]) when [onTap] is set.
class PartTag extends StatelessWidget {
  const PartTag(this.part, {super.key, this.onTap, this.compact = false, this.label});

  final Part part;
  final VoidCallback? onTap;
  final bool compact;

  /// Shown instead of the part's name (e.g. "Him" / "Her").
  final String? label;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final pc = c.part(part);
    final tag = Container(
      height: compact ? 22 : 28,
      padding: EdgeInsets.symmetric(horizontal: compact ? 6 : 8),
      decoration: BoxDecoration(color: c.fill, borderRadius: BorderRadius.circular(UiRadius.tag)),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: compact ? 6 : 8,
            height: compact ? 6 : 8,
            decoration: BoxDecoration(color: pc, shape: BoxShape.circle),
          ),
          SizedBox(width: compact ? 4 : 6),
          Text(
            label ?? partLabel[part]!,
            style: TextStyle(color: c.text, fontWeight: FontWeight.w500, fontSize: compact ? 11 : 12),
          ),
          if (onTap != null) ...[
            const SizedBox(width: 2),
            Icon(Icons.unfold_more_rounded, size: compact ? 12 : 14, color: c.textFaint),
          ],
        ],
      ),
    );
    return onTap == null ? tag : Pressable(onTap: onTap, child: tag);
  }
}

/// Toggleable pill: soft grey fill; when selected, a [color] tint (accent by
/// default) with [color] text.
class ChoicePill extends StatelessWidget {
  const ChoicePill({
    super.key,
    required this.label,
    required this.selected,
    required this.onTap,
    this.emoji,
    this.color,
    this.icon,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;
  final String? emoji;
  final IconData? icon;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final tone = color ?? c.accent;
    return Pressable(
      onTap: onTap,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 150),
        height: 38,
        padding: const EdgeInsets.symmetric(horizontal: 16),
        decoration: BoxDecoration(
          color: selected ? c.tint(tone, 14) : c.fill,
          borderRadius: BorderRadius.circular(AppRadius.full),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (emoji != null) ...[Text(emoji!, style: const TextStyle(fontSize: 15)), const SizedBox(width: 6)],
            if (icon != null) ...[Icon(icon, size: 16, color: selected ? tone : c.textMuted), const SizedBox(width: 6)],
            Text(
              label,
              style: TextStyle(
                color: selected ? tone : c.text,
                fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                fontSize: 14,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Small tinted label (web `Badge`): [color] text on a 12% tint, 6px radius.
class AppBadge extends StatelessWidget {
  const AppBadge(this.label, {super.key, this.color, this.icon});

  final String label;
  final Color? color;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final tone = color ?? c.textMuted;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(color: c.tint(tone, 12), borderRadius: BorderRadius.circular(AppRadius.full)),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[Icon(icon, size: 12, color: tone), const SizedBox(width: 4)],
          Text(
            label,
            style: TextStyle(color: tone, fontSize: 12, fontWeight: FontWeight.w600),
          ),
        ],
      ),
    );
  }
}

enum NoticeTone { info, warn, error }

/// Inline message box: soft tinted fill, icon, text. No border.
class Notice extends StatelessWidget {
  const Notice({super.key, required this.child, this.tone = NoticeTone.info});

  /// Usually a [Text]; it gets the body style.
  final Widget child;
  final NoticeTone tone;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final color = switch (tone) {
      NoticeTone.info => c.info,
      NoticeTone.warn => c.warning,
      NoticeTone.error => c.danger,
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      decoration: BoxDecoration(color: c.tint(color, 10), borderRadius: BorderRadius.circular(UiRadius.control)),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.only(top: 2),
            child: Icon(
              tone == NoticeTone.info ? Icons.info_outline_rounded : Icons.warning_amber_rounded,
              size: 16,
              color: color,
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: DefaultTextStyle.merge(
              style: context.text.bodyMedium?.copyWith(color: c.text),
              child: child,
            ),
          ),
        ],
      ),
    );
  }
}

/// The Melody mark: the app icon's red rounded tile with a white "A" whose
/// crossbar is a sound wave (web `LogoMark`, the launcher icons and the splash).
class AppMark extends StatelessWidget {
  const AppMark({super.key, this.size = 24});

  final double size;

  @override
  Widget build(BuildContext context) => CustomPaint(size: Size.square(size), painter: const _MarkPainter());
}

/// The mark and the name. [byline] adds "by Aashita" under the name: used
/// before the app proper (splash, welcome, sign-in); inside the app the name is
/// just "Melody" (web `Logo`).
class AppLogo extends StatelessWidget {
  const AppLogo({super.key, this.compact = false, this.byline = false, this.size = 18});

  final bool compact;
  final bool byline;

  /// The name's font size; the mark is a little taller.
  final double size;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final mark = AppMark(size: byline ? size * 1.78 : size * 1.33);
    if (compact) return Semantics(label: 'Melody', child: mark);
    final name = Text(
      'Melody',
      style: displayStyle(fontSize: size, color: c.text, height: 1.1).copyWith(letterSpacing: -0.4),
    );
    return Semantics(
      label: byline ? 'Melody by Aashita' : 'Melody',
      excludeSemantics: true,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          mark,
          SizedBox(width: size * 0.45),
          if (!byline)
            name
          else
            Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                name,
                Text(
                  'by Aashita',
                  style: context.text.labelSmall?.copyWith(
                    color: c.textMuted,
                    fontSize: size * 0.62,
                    fontWeight: FontWeight.w500,
                    letterSpacing: 0.3,
                    height: 1.2,
                  ),
                ),
              ],
            ),
        ],
      ),
    );
  }
}

class _MarkPainter extends CustomPainter {
  const _MarkPainter();

  // The icon's colours: a diagonal coral-red gradient.
  static const _top = Color(0xFFFF5A68);
  static const _bottom = Color(0xFFD5283F);

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & size;
    canvas.drawRRect(
      RRect.fromRectAndRadius(rect, Radius.circular(size.width * 0.23)),
      Paint()..shader = const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [_top, _bottom]).createShader(rect),
    );
    // Drawn on the icon's 1024 grid.
    canvas.scale(size.width / 1024);
    final ink = Paint()
      ..color = Colors.white
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    canvas.drawPath(
      Path()
        ..moveTo(318, 784)
        ..lineTo(512, 258)
        ..lineTo(706, 784),
      ink..strokeWidth = 104,
    );
    canvas.drawPath(
      Path()
        ..moveTo(384, 628)
        ..quadraticBezierTo(417, 574, 450, 628)
        ..quadraticBezierTo(483, 682, 516, 628)
        ..quadraticBezierTo(549, 574, 582, 628)
        ..quadraticBezierTo(615, 682, 648, 628),
      ink..strokeWidth = 52,
    );
  }

  @override
  bool shouldRepaint(_MarkPainter old) => false;
}

/// Square artwork for a song. A catalog song shows its video thumbnail
/// (the colour tile shows while it loads or if it fails); any other song gets
/// a flat tile in its mood colour with the title's initial and a short
/// waveform strip unique to the song.
class SongCover extends StatelessWidget {
  const SongCover({super.key, required this.song, this.size = 56, this.radius, this.showIcon = true});

  final Song song;
  final double size;
  final double? radius;

  /// Shows the initial and waveform (off for a plain colour tile).
  final bool showIcon;

  @override
  Widget build(BuildContext context) {
    final r =
        radius ??
        (size >= 120
            ? UiRadius.card
            : size >= 60
            ? UiRadius.control
            : UiRadius.tag);
    final thumb = song.source == SongSource.catalog ? (song.catalog?.thumbnailUrl ?? '') : '';
    final tile = _tile(context);
    return ClipRRect(
      borderRadius: BorderRadius.circular(r),
      child: SizedBox(
        width: size,
        height: size,
        child: thumb.isEmpty
            ? tile
            : Image.network(
                thumb,
                fit: BoxFit.cover,
                width: size,
                height: size,
                gaplessPlayback: true,
                semanticLabel: '${song.title} artwork',
                frameBuilder: (_, child, frame, sync) => sync || frame != null ? child : tile,
                errorBuilder: (_, _, _) => tile,
              ),
      ),
    );
  }

  Widget _tile(BuildContext context) {
    final c = context.colors;
    // Same ink in both themes: the mood colour, deepened just enough for white type.
    final base = Color.lerp(const Color(0xFF1D1D1F), hexColor(song.coverGradient[0]), 0.84)!;
    final big = size >= 120;
    final initial = song.title.trim().isEmpty ? 'S' : song.title.trim()[0].toUpperCase();
    final bars = _seeded(song.id, big ? 28 : 12);
    final pad = big ? 16.0 : size * 0.1;
    final dot = big ? 10.0 : (size * 0.1).clamp(5.0, 7.0);
    return Container(
      width: size,
      height: size,
      color: base,
      child: !showIcon
          ? null
          : Stack(
              children: [
                Positioned(
                  top: big ? 12 : size * 0.06,
                  left: pad,
                  child: Text(
                    initial,
                    style: displayStyle(
                      fontSize: big ? size * 0.36 : size * 0.4,
                      color: Colors.white.withValues(alpha: 0.9),
                      height: 1,
                    ),
                  ),
                ),
                Positioned(
                  left: pad,
                  right: pad,
                  bottom: big ? 16 : size * 0.1,
                  height: big ? 40 : size * 0.2,
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      for (var i = 0; i < bars.length; i++) ...[
                        if (i > 0) SizedBox(width: big ? 3 : 1),
                        Expanded(
                          child: FractionallySizedBox(
                            heightFactor: 0.2 + bars[i] * 0.8,
                            alignment: Alignment.bottomCenter,
                            child: DecoratedBox(
                              decoration: BoxDecoration(
                                color: Colors.white.withValues(alpha: 0.45),
                                borderRadius: BorderRadius.circular(AppRadius.full),
                              ),
                            ),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
                if (song.isDuet)
                  Positioned(
                    top: big ? 16 : size * 0.07,
                    right: big ? 16 : size * 0.07,
                    child: Row(
                      children: [
                        for (final pc in [c.male, c.female]) ...[
                          Container(
                            width: dot,
                            height: dot,
                            margin: const EdgeInsets.only(left: 3),
                            decoration: BoxDecoration(
                              color: pc,
                              shape: BoxShape.circle,
                              border: Border.all(color: Colors.white.withValues(alpha: 0.7)),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
              ],
            ),
    );
  }
}

/// Second line under a song title: the artist for a catalog song, otherwise
/// the style ("Filmi ghazal · Dadra").
String songSubtitle(Song song) {
  final artist = song.catalog?.artist.trim() ?? '';
  if (song.source == SongSource.catalog && artist.isNotEmpty) return artist;
  return styleLabel(song);
}

/// Deterministic 0..1 values from a string (same hash as the web cover).
List<double> _seeded(String key, int n) {
  const mask = 0xFFFFFFFF;
  int imul(int a, int b) => (a * b) & mask;
  var h = 2166136261;
  for (final u in key.codeUnits) {
    h = imul(h ^ u, 16777619);
  }
  return List.generate(n, (_) {
    h = imul(h ^ (h >>> 15), 2246822507);
    h = imul(h ^ (h >>> 13), 3266489909);
    h = (h ^ (h >>> 16)) & mask;
    return h / 4294967295;
  });
}

/// Label + animated thin bar (web `StatBar`). [color] defaults to the
/// score colour of [value].
class StatBar extends StatelessWidget {
  const StatBar({super.key, required this.label, required this.value, this.color, this.suffix = '%'});

  final String label;
  final int value; // 0..100
  final Color? color;
  final String suffix;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final fill = color ?? c.score(value);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.baseline,
          textBaseline: TextBaseline.alphabetic,
          children: [
            Text(label, style: context.text.bodyMedium?.copyWith(color: c.textMuted)),
            const Spacer(),
            Text('$value$suffix', style: monoStyle(fontSize: 13, color: c.text)),
          ],
        ),
        const SizedBox(height: 6),
        TweenAnimationBuilder<double>(
          tween: Tween(begin: 0, end: value.clamp(0, 100) / 100),
          duration: const Duration(milliseconds: 700),
          curve: Curves.easeOutCubic,
          builder: (_, v, _) => ClipRRect(
            borderRadius: BorderRadius.circular(AppRadius.full),
            child: Stack(
              children: [
                Container(height: 6, color: c.border),
                FractionallySizedBox(
                  widthFactor: v,
                  child: Container(
                    height: 6,
                    decoration: BoxDecoration(color: fill, borderRadius: BorderRadius.circular(AppRadius.full)),
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

/// Small square icon badge: [color] icon on a 10% tint, 8px radius.
class IconBadge extends StatelessWidget {
  const IconBadge(this.icon, {super.key, this.color, this.size = 40});

  final IconData icon;

  /// Defaults to the accent.
  final Color? color;
  final double size;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final tone = color ?? c.accent;
    // Keeps its square size (start-aligned) even when the parent forces a
    // tight width, e.g. as a direct ListView child.
    return Align(
      alignment: AlignmentDirectional.centerStart,
      widthFactor: 1,
      heightFactor: 1,
      child: Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          color: c.tint(tone, 10),
          borderRadius: BorderRadius.circular(size >= 48 ? UiRadius.control : size * 0.3),
        ),
        child: Icon(icon, color: tone, size: size * 0.5),
      ),
    );
  }
}

/// Empty / info state: a faint icon, a display title and muted copy.
class EmptyState extends StatelessWidget {
  const EmptyState({super.key, required this.icon, required this.title, this.message, this.action});

  final IconData icon;
  final String title;
  final String? message;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Padding(
      padding: const EdgeInsets.all(AppSpacing.xl),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 32, color: c.textFaint),
          const SizedBox(height: AppSpacing.lg),
          Text(title, style: context.text.titleLarge, textAlign: TextAlign.center),
          if (message != null) ...[
            const SizedBox(height: 6),
            Text(
              message!,
              style: context.text.bodyMedium?.copyWith(color: c.textMuted),
              textAlign: TextAlign.center,
            ),
          ],
          if (action != null) ...[const SizedBox(height: AppSpacing.xl), action!],
        ],
      ),
    );
  }
}

/// Centered spinner for a screen or section that is loading.
class LoadingView extends StatelessWidget {
  const LoadingView({super.key, this.label, this.compact = false});

  final String? label;

  /// Inline (inside a list) instead of filling the screen.
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final body = Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2)),
        if (label != null) ...[
          const SizedBox(height: AppSpacing.md),
          Text(
            label!,
            style: context.text.bodyMedium?.copyWith(color: context.colors.textMuted),
            textAlign: TextAlign.center,
          ),
        ],
      ],
    );
    return compact
        ? Padding(
            padding: const EdgeInsets.symmetric(vertical: AppSpacing.xl),
            child: Center(child: body),
          )
        : Center(child: body);
  }
}

/// Error message with a retry button. Shows the server's message as-is
/// (including `ai_refused` explanations).
class ErrorView extends StatelessWidget {
  const ErrorView({super.key, required this.error, this.onRetry, this.compact = false, this.title});

  final Object error;
  final VoidCallback? onRetry;
  final bool compact;
  final String? title;

  @override
  Widget build(BuildContext context) {
    final e = error;
    final offline = e is ApiException && e.isUnreachable;
    final message = e is ApiException ? e.userMessage : 'Something went wrong. Please try again.';
    final view = EmptyState(
      icon: offline ? Icons.cloud_off_rounded : Icons.error_outline_rounded,
      title: title ?? (offline ? "Can't reach Melody" : 'Something went wrong'),
      message: message,
      action: onRetry == null
          ? null
          : GhostButton(label: 'Try again', icon: Icons.refresh_rounded, expand: false, onPressed: onRetry),
    );
    return compact ? view : Center(child: SingleChildScrollView(child: view));
  }
}

/// Message for any error thrown by a store call.
String errorText(Object e) => e is ApiException ? e.userMessage : 'Something went wrong. Please try again.';

/// Shows [e] in a snackbar.
void showError(BuildContext context, Object e) {
  ScaffoldMessenger.maybeOf(context)
    ?..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(errorText(e))));
}

String capitalize(String s) => s.isEmpty ? s : s[0].toUpperCase() + s.substring(1);

const genreLabel = {
  Genre.pop: 'Pop',
  Genre.bollywood: 'Bollywood',
  Genre.acoustic: 'Acoustic',
  Genre.rnb: 'R&B',
  Genre.rock: 'Rock',
  Genre.lofi: 'Lo-fi',
  Genre.edm: 'EDM',
  Genre.ghazal: 'Classical ghazal',
  Genre.filmiGhazal: 'Filmi ghazal',
  Genre.modernGhazal: 'Modern ghazal',
  Genre.sufiGhazal: 'Sufi ghazal',
  Genre.dancePop: 'Dance pop',
  Genre.house: 'House',
  Genre.disco: 'Disco',
  Genre.bollywoodRomantic: 'Bollywood romantic',
  Genre.bollywoodDance: 'Bollywood dance',
  Genre.bollywood90s: '90s Bollywood',
  Genre.retroBollywood: 'Retro Bollywood',
  Genre.qawwali: 'Qawwali',
  Genre.sufiRock: 'Sufi rock',
  Genre.bhangra: 'Bhangra',
  Genre.punjabiPop: 'Punjabi pop',
  Genre.garba: 'Garba',
  Genre.rajasthaniFolk: 'Rajasthani folk',
  Genre.baul: 'Baul',
  Genre.indieFolk: 'Indie folk',
  Genre.hindustani: 'Hindustani classical',
  Genre.thumri: 'Thumri',
  Genre.bhajan: 'Bhajan',
  Genre.indianFusion: 'Indian fusion',
  Genre.softRock: 'Soft rock',
  Genre.country: 'Country',
  Genre.blues: 'Blues',
  Genre.hipHop: 'Hip-hop',
  Genre.jazz: 'Jazz',
  Genre.reggae: 'Reggae',
};

/// Rhythm picker labels: name and the cycle or meter shown under it.
const rhythmLabel = {
  Rhythm.auto: ('Auto', 'fits the genre'),
  Rhythm.keherwa: ('Keherwa', '8 beats'),
  Rhythm.dadra: ('Dadra', '6 beats · 6/8'),
  Rhythm.rupak: ('Rupak', '7 beats'),
  Rhythm.teentaal: ('Teentaal', '16 beats'),
  Rhythm.straight: ('Straight', '4/4'),
  Rhythm.swing: ('Swing', 'shuffle'),
  Rhythm.waltz: ('Waltz', '3/4'),
};

/// "Filmi ghazal", plus the rhythm when chosen and "Light" for the soft feel.
String styleLabel(Song song) => [
  genreLabel[song.genre]!,
  if (song.rhythm != Rhythm.auto) rhythmLabel[song.rhythm]!.$1,
  if (song.light) 'Light',
].join(' · ');

const sectionLabel = {
  SectionKind.intro: 'Intro',
  SectionKind.verse: 'Verse',
  SectionKind.prechorus: 'Pre-chorus',
  SectionKind.chorus: 'Chorus',
  SectionKind.bridge: 'Bridge',
  SectionKind.outro: 'Outro',
};

const choiceLabel = {
  SingChoice.male: 'Male part',
  SingChoice.female: 'Female part',
  SingChoice.both: 'Both parts',
  SingChoice.solo: 'Solo (full song)',
};

/// Colour for a sing choice. Pass [palette] (`context.colors`) inside a
/// subtree pinned to dark; otherwise the app-wide palette is used.
Color choiceColor(SingChoice c, [AppPalette? palette]) {
  final p = palette ?? AppPalette.current;
  return switch (c) {
    SingChoice.male => p.male,
    SingChoice.female => p.female,
    SingChoice.both => p.both,
    SingChoice.solo => p.accent3,
  };
}

/// "2 days ago" style label for an ISO timestamp.
String relativeDate(String iso) {
  final d = DateTime.tryParse(iso);
  if (d == null) return '';
  final diff = DateTime.now().difference(d);
  if (diff.inMinutes < 1) return 'just now';
  if (diff.inHours < 1) return '${diff.inMinutes} min ago';
  if (diff.inDays < 1) return '${diff.inHours} h ago';
  if (diff.inDays == 1) return 'yesterday';
  if (diff.inDays < 7) return '${diff.inDays} days ago';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  final l = d.toLocal();
  return '${l.day} ${months[l.month - 1]}';
}

/// One choice in a [SegmentedControl].
class Segment<T> {
  const Segment(this.value, this.label, {this.icon, this.count, this.caption});

  final T value;
  final String label;

  /// Shown before the label.
  final IconData? icon;

  /// Shown after the label in mono, e.g. a number of items.
  final String? count;

  /// Second line under the label in mono, e.g. "~96 bpm".
  final String? caption;
}

/// Segmented switch: soft grey track, the selected segment a raised white thumb.
/// Segments share the width when [expand], otherwise the track hugs them.
/// A null [onChanged] disables it.
class SegmentedControl<T> extends StatelessWidget {
  const SegmentedControl({
    super.key,
    required this.segments,
    required this.selected,
    required this.onChanged,
    this.expand = true,
  });

  final List<Segment<T>> segments;
  final T selected;
  final ValueChanged<T>? onChanged;
  final bool expand;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    Widget segment(Segment<T> s) {
      final on = s.value == selected;
      final label = Row(
        mainAxisSize: MainAxisSize.min,
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          if (s.icon != null) ...[Icon(s.icon, size: 16, color: on ? c.text : c.textFaint), const SizedBox(width: 6)],
          Flexible(
            child: Text(
              s.label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: context.text.labelLarge?.copyWith(
                color: on ? c.text : c.textMuted,
                fontWeight: on ? FontWeight.w600 : FontWeight.w500,
              ),
            ),
          ),
          if (s.count != null) ...[
            const SizedBox(width: 6),
            Text(s.count!, style: monoStyle(fontSize: 12.5, color: c.textFaint)),
          ],
        ],
      );
      final tile = Semantics(
        button: true,
        selected: on,
        enabled: onChanged != null,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: onChanged == null || on
              ? null
              : () {
                  HapticFeedback.selectionClick();
                  onChanged!(s.value);
                },
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 150),
            constraints: const BoxConstraints(minHeight: 36),
            padding: EdgeInsets.symmetric(horizontal: expand ? 8 : 16, vertical: 6),
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: on ? c.thumb : Colors.transparent,
              borderRadius: BorderRadius.circular(UiRadius.control - 3),
              boxShadow: on ? c.softShadow : null,
            ),
            child: s.caption == null
                ? label
                : Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      label,
                      Text(s.caption!, style: monoStyle(fontSize: 10.5, color: c.textFaint)),
                    ],
                  ),
          ),
        ),
      );
      return expand ? Expanded(child: tile) : tile;
    }

    return Container(
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(color: c.fill, borderRadius: BorderRadius.circular(UiRadius.control)),
      child: Row(
        mainAxisSize: expand ? MainAxisSize.max : MainAxisSize.min,
        children: [
          for (var i = 0; i < segments.length; i++) ...[if (i > 0) const SizedBox(width: 4), segment(segments[i])],
        ],
      ),
    );
  }
}
