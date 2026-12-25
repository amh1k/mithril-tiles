package realtime

import "testing"

func TestStrokeValidation(t *testing.T) {
	valid := DrawStroke{FromX: 0, FromY: 1, ToX: 0.5, ToY: 0.5, Color: "#1a2B3c", BrushSize: 0.2}
	if !valid.valid() {
		t.Fatal("valid stroke was refused")
	}
	for name, change := range map[string]func(*DrawStroke){
		"negative position": func(s *DrawStroke) { s.FromX = -0.01 },
		"position outside":  func(s *DrawStroke) { s.ToY = 1e300 },
		"no brush":          func(s *DrawStroke) { s.BrushSize = 0 },
		"large brush":       func(s *DrawStroke) { s.BrushSize = 0.21 },
		"named color":       func(s *DrawStroke) { s.Color = "red" },
		"long color":        func(s *DrawStroke) { s.Color = "#0000000" },
		"color with a line": func(s *DrawStroke) { s.Color = "#000000\n" },
	} {
		stroke := valid
		change(&stroke)
		if stroke.valid() {
			t.Errorf("%s was accepted", name)
		}
	}
}
