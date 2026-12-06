import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../core/core.dart';

/// A lyric line that fills in time, karaoke style: sung words are in [color],
/// the word being sung fills smoothly from left to right over an underline,
/// and the words to come stay readable in [textColor].
class TypedLine extends StatefulWidget {
  const TypedLine({
    super.key,
    required this.words,
    required this.now,
    required this.style,
    required this.color,
    required this.textColor,
  });

  final List<WordTiming> words;

  /// Song time in ms.
  final ValueListenable<double> now;
  final TextStyle style;
  final Color color;
  final Color textColor;

  @override
  State<TypedLine> createState() => _TypedLineState();
}

class _TypedLineState extends State<TypedLine> {
  final _plain = TextPainter(textDirection: TextDirection.ltr);
  final _sung = TextPainter(textDirection: TextDirection.ltr);

  @override
  void dispose() {
    _plain.dispose();
    _sung.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final text = widget.words.map((w) => w.text).join(' ');
    final style = DefaultTextStyle.of(context).style.merge(widget.style);
    final scaler = MediaQuery.textScalerOf(context);
    return Semantics(
      label: text,
      child: LayoutBuilder(
        builder: (context, box) {
          for (final (p, color) in [(_plain, widget.textColor), (_sung, widget.color)]) {
            p
              ..text = TextSpan(text: text, style: style.copyWith(color: color))
              ..textScaler = scaler
              ..layout(maxWidth: box.maxWidth);
          }
          return CustomPaint(
            size: Size(box.maxWidth, _plain.height),
            painter: _TypedLinePainter(
              words: widget.words,
              now: widget.now,
              plain: _plain,
              sung: _sung,
              color: widget.color,
            ),
          );
        },
      ),
    );
  }
}

class _TypedLinePainter extends CustomPainter {
  _TypedLinePainter({
    required this.words,
    required this.now,
    required this.plain,
    required this.sung,
    required this.color,
  }) : super(repaint: now);

  final List<WordTiming> words;
  final ValueListenable<double> now;
  final TextPainter plain;
  final TextPainter sung;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    plain.paint(canvas, Offset.zero);
    final at = wordProgress(words, now.value);
    if (at.index < 0) return;
    // Clip by width, not by cutting the string: Hindi letters join up and must
    // stay in one run of text.
    final clip = Path();
    Rect? underline;
    var offset = 0;
    for (var i = 0; i <= at.index; i++) {
      final end = offset + words[i].text.length;
      final current = i == at.index && at.frac < 1;
      // Smooth, left to right over the word's own time, every frame.
      final fill = current ? at.frac : 1.0;
      final boxes = sung.getBoxesForSelection(TextSelection(baseOffset: offset, extentOffset: end));
      // Usually one box; more when a long word wraps, filled one after another.
      final total = boxes.fold<double>(0, (s, b) => s + (b.right - b.left));
      var left = fill * total;
      for (final b in boxes) {
        final w = math.min(left, b.right - b.left);
        if (w > 0) clip.addRect(Rect.fromLTRB(b.left, b.top, b.left + w, b.bottom));
        left -= w;
      }
      if (current && boxes.isNotEmpty) {
        final b = boxes.first;
        underline = Rect.fromLTWH(b.left, b.bottom - 3, b.right - b.left, 3);
      }
      offset = end + 1;
    }
    canvas.save();
    canvas.clipPath(clip);
    sung.paint(canvas, Offset.zero);
    canvas.restore();
    if (underline != null) canvas.drawRect(underline, Paint()..color = color);
  }

  @override
  bool shouldRepaint(_TypedLinePainter old) => true;
}
