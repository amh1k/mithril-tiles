package realtime

import "testing"

func TestAnswerMatching(t *testing.T) {
	for _, test := range []struct {
		text, answer string
		is, mentions bool
	}{
		{"castle", "castle", true, true},
		{"  CASTLE! ", "castle", true, true},
		{"is it a castle?", "castle", false, true},
		{"(castle)", "castle", true, true},
		{"castle's", "castle", false, true},
		{"cas\u00adtle", "castle", true, true},
		{"castles", "castle", false, false},
		{"sandcastle", "castle", false, false},
		{"Ice-Cream", "ice cream", true, true},
		{"i want ice   cream now", "Ice Cream", false, true},
		{"ice and cream", "ice cream", false, false},
		{"ice", "ice cream", false, false},
		{"ice ice cream", "ice cream", false, true},
		{"ÉCOLE", "école", true, true},
		{"une école!", "École", false, true},
		{"écolerie", "école", false, false},
		{"I like 🍕 a lot", "🍕", false, true},
		{"...", "castle", false, false},
		{"", "castle", false, false},
		{"anything", "", false, false},
	} {
		if got := isAnswer(test.text, test.answer); got != test.is {
			t.Errorf("isAnswer(%q, %q) = %t", test.text, test.answer, got)
		}
		if got := mentionsAnswer(test.text, test.answer); got != test.mentions {
			t.Errorf("mentionsAnswer(%q, %q) = %t", test.text, test.answer, got)
		}
	}
}
