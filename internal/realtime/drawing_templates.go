package realtime

import "math"

// line draws connected segments through the given points: x1, y1, x2, y2, ...
func line(points ...float64) []DrawStroke {
	var strokes []DrawStroke
	for i := 0; i+3 < len(points); i += 2 {
		strokes = append(strokes, stroke(points[i], points[i+1], points[i+2], points[i+3]))
	}
	return strokes
}

// oval draws a closed curve around a center.
func oval(x, y, width, height float64) []DrawStroke {
	const segments = 10
	points := make([]float64, 0, 2*(segments+1))
	for i := range segments + 1 {
		sin, cos := math.Sincos(2 * math.Pi * float64(i) / segments)
		points = append(points, x+cos*width/2, y+sin*height/2)
	}
	return line(points...)
}

func drawing(parts ...[]DrawStroke) []DrawStroke {
	var strokes []DrawStroke
	for _, part := range parts {
		strokes = append(strokes, part...)
	}
	return strokes
}

// drawingTemplates are what bots can draw without AI.
var drawingTemplates = map[string][]DrawStroke{
	"house": drawing(
		line(0.3, 0.7, 0.7, 0.7, 0.7, 0.4, 0.3, 0.4, 0.3, 0.7),
		line(0.3, 0.4, 0.5, 0.2, 0.7, 0.4),
	),
	"tree": drawing(
		line(0.5, 0.75, 0.5, 0.5),
		line(0.5, 0.2, 0.3, 0.55, 0.7, 0.55, 0.5, 0.2),
	),
	"sun": drawing(
		oval(0.5, 0.5, 0.3, 0.3),
		line(0.5, 0.3, 0.5, 0.15), line(0.5, 0.7, 0.5, 0.85),
		line(0.3, 0.5, 0.15, 0.5), line(0.7, 0.5, 0.85, 0.5),
		line(0.36, 0.36, 0.25, 0.25), line(0.64, 0.36, 0.75, 0.25),
		line(0.36, 0.64, 0.25, 0.75), line(0.64, 0.64, 0.75, 0.75),
	),
	"star": line(0.5, 0.15, 0.71, 0.79, 0.17, 0.39, 0.83, 0.39, 0.29, 0.79, 0.5, 0.15),
	"cat": drawing(
		oval(0.5, 0.55, 0.4, 0.4),
		line(0.33, 0.43, 0.33, 0.22, 0.45, 0.36), line(0.55, 0.36, 0.67, 0.22, 0.67, 0.43),
		line(0.43, 0.5, 0.43, 0.53), line(0.57, 0.5, 0.57, 0.53),
		line(0.45, 0.64, 0.5, 0.6, 0.55, 0.64),
		line(0.38, 0.59, 0.2, 0.55), line(0.38, 0.62, 0.2, 0.65),
		line(0.62, 0.59, 0.8, 0.55), line(0.62, 0.62, 0.8, 0.65),
	),
	"fish": drawing(
		oval(0.45, 0.5, 0.5, 0.26),
		line(0.7, 0.5, 0.85, 0.36, 0.85, 0.64, 0.7, 0.5),
		line(0.31, 0.45, 0.32, 0.46),
	),
	"car": drawing(
		line(0.15, 0.62, 0.15, 0.48, 0.3, 0.48, 0.38, 0.34, 0.62, 0.34, 0.72, 0.48, 0.85, 0.5, 0.85, 0.62, 0.15, 0.62),
		oval(0.3, 0.64, 0.14, 0.14), oval(0.7, 0.64, 0.14, 0.14),
	),
	"boat": drawing(
		line(0.2, 0.6, 0.8, 0.6, 0.68, 0.76, 0.32, 0.76, 0.2, 0.6),
		line(0.5, 0.6, 0.5, 0.2, 0.72, 0.52, 0.5, 0.52),
	),
	"flower": drawing(
		oval(0.5, 0.35, 0.12, 0.12),
		oval(0.5, 0.22, 0.13, 0.14), oval(0.5, 0.48, 0.13, 0.14),
		oval(0.37, 0.35, 0.14, 0.13), oval(0.63, 0.35, 0.14, 0.13),
		line(0.5, 0.55, 0.5, 0.88), line(0.5, 0.75, 0.62, 0.66),
	),
	"mountain": drawing(
		line(0.1, 0.75, 0.38, 0.25, 0.6, 0.62), line(0.5, 0.46, 0.65, 0.35, 0.9, 0.75, 0.1, 0.75),
		line(0.31, 0.38, 0.36, 0.42, 0.4, 0.37, 0.45, 0.38),
	),
	"cup": drawing(
		line(0.3, 0.35, 0.34, 0.72, 0.58, 0.72, 0.62, 0.35, 0.3, 0.35),
		line(0.61, 0.42, 0.74, 0.44, 0.72, 0.58, 0.6, 0.62),
	),
	"umbrella": drawing(
		line(0.2, 0.48, 0.27, 0.32, 0.4, 0.23, 0.5, 0.21, 0.6, 0.23, 0.73, 0.32, 0.8, 0.48),
		line(0.2, 0.48, 0.3, 0.43, 0.4, 0.48, 0.5, 0.43, 0.6, 0.48, 0.7, 0.43, 0.8, 0.48),
		line(0.5, 0.43, 0.5, 0.78, 0.46, 0.83, 0.41, 0.78),
	),
	"ladder": drawing(
		line(0.4, 0.15, 0.4, 0.85), line(0.6, 0.15, 0.6, 0.85),
		line(0.4, 0.27, 0.6, 0.27), line(0.4, 0.42, 0.6, 0.42),
		line(0.4, 0.57, 0.6, 0.57), line(0.4, 0.72, 0.6, 0.72),
	),
	"snowman": drawing(
		oval(0.5, 0.68, 0.36, 0.32), oval(0.5, 0.42, 0.25, 0.22), oval(0.5, 0.24, 0.16, 0.14),
		line(0.34, 0.42, 0.2, 0.32), line(0.66, 0.42, 0.8, 0.32),
		line(0.41, 0.17, 0.59, 0.17), line(0.45, 0.17, 0.45, 0.08, 0.55, 0.08, 0.55, 0.17),
	),
	"kite": drawing(
		line(0.5, 0.15, 0.68, 0.38, 0.5, 0.65, 0.32, 0.38, 0.5, 0.15),
		line(0.5, 0.15, 0.5, 0.65), line(0.32, 0.38, 0.68, 0.38),
		line(0.5, 0.65, 0.56, 0.73, 0.46, 0.8, 0.54, 0.88),
	),
}

// fallbackDrawing stands for any other word.
var fallbackDrawing = line(0.35, 0.35, 0.65, 0.35, 0.65, 0.65, 0.35, 0.65, 0.35, 0.35)

func stroke(fromX, fromY, toX, toY float64) DrawStroke {
	return DrawStroke{
		FromX:     fromX,
		FromY:     fromY,
		ToX:       toX,
		ToY:       toY,
		Color:     "#000000",
		BrushSize: 0.012,
	}
}
