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

func TestGuessLength(t *testing.T) {
	for _, test := range []struct {
		text, answer string
		want         bool
	}{
		{"castle", "castle", true},
		{"I think it's a castle", "castle", true},
		{"I think it’s the castle's", "castle", true},
		{"a'tower'house'river'lake'castle", "castle", false},
		{"could it be a castle", "castle", true},
		{"could it be a big castle", "castle", false},
		{"tower,house.castle/river-lake+hill", "castle", false},
		{"is it maybe an ice cream", "ice cream", true},
		{"is it maybe a cold ice cream", "ice cream", false},
		{"I like 🍕 a lot", "🍕", true},
		{"🍔🍟🌭🌮🍕🍿", "🍕", false},
	} {
		if got := isGuessLength(test.text, test.answer); got != test.want {
			t.Errorf("isGuessLength(%q, %q) = %t", test.text, test.answer, got)
		}
	}
}
