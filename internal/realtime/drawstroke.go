package realtime

import (
	"encoding/json"
	"regexp"
	"slices"

	"github.com/google/uuid"
)

// maxCanvasStrokes is how much of a drawing is kept for players who join late.
// It fits a round of a client that sends 60 strokes per second. Beyond it the
// oldest strokes are dropped.
const maxCanvasStrokes = 4000

type DrawStroke struct {
	ActorID   uuid.UUID `json:"actor_id"`
	From      string    `json:"from"`
	RoomCode  string    `json:"room_code"`
	FromX     float64   `json:"from_x"`
	FromY     float64   `json:"from_y"`
	ToX       float64   `json:"to_x"`
	ToY       float64   `json:"to_y"`
	Color     string    `json:"color"`
	BrushSize float64   `json:"brush_size"`
}

const maxBrushSize = 0.2

var strokeColor = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

// valid reports whether a stroke of a player or bot can be shown to others.
// Positions and sizes are relative to the canvas.
func (s DrawStroke) valid() bool {
	for _, position := range []float64{s.FromX, s.FromY, s.ToX, s.ToY} {
		if position < 0 || position > 1 {
			return false
		}
	}
	return s.BrushSize > 0 && s.BrushSize <= maxBrushSize && strokeColor.MatchString(s.Color)
}

const maxBotStrokes = 64

// validBotDrawing checks strokes that may come from an AI model.
func validBotDrawing(strokes []DrawStroke) bool {
	if len(strokes) == 0 || len(strokes) > maxBotStrokes {
		return false
	}
	return !slices.ContainsFunc(strokes, func(stroke DrawStroke) bool { return !stroke.valid() })
}

// canvasStroke is a stroke without its author, who is the drawer of the round.
type canvasStroke struct {
	FromX     float64 `json:"from_x"`
	FromY     float64 `json:"from_y"`
	ToX       float64 `json:"to_x"`
	ToY       float64 `json:"to_y"`
	Color     string  `json:"color"`
	BrushSize float64 `json:"brush_size"`
}

func drawStrokeMessage(stroke DrawStroke) (string, error) {
	encoded, err := json.Marshal(struct {
		Type string     `json:"type"`
		Data DrawStroke `json:"data"`
	}{Type: "draw_stroke", Data: stroke})
	return string(encoded), err
}

func canvasStateMessage(roundNumber int, strokes []DrawStroke) (string, error) {
	payload := struct {
		Type string `json:"type"`
		Data struct {
			RoundNumber int            `json:"round_number"`
			Strokes     []canvasStroke `json:"strokes"`
		} `json:"data"`
	}{Type: "canvas_state"}
	payload.Data.RoundNumber = roundNumber
	payload.Data.Strokes = make([]canvasStroke, len(strokes))
	for i, stroke := range strokes {
		payload.Data.Strokes[i] = canvasStroke{
			FromX:     stroke.FromX,
			FromY:     stroke.FromY,
			ToX:       stroke.ToX,
			ToY:       stroke.ToY,
			Color:     stroke.Color,
			BrushSize: stroke.BrushSize,
		}
	}
	encoded, err := json.Marshal(payload)
	return string(encoded), err
}
