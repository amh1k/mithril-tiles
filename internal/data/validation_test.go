package data

import (
	"strings"
	"testing"

	"github.com/google/uuid"
	"mithrilTiles.abdulmoiz.net/internal/validator"
)

func TestIdentityValidation(t *testing.T) {
	tests := []struct {
		name     string
		validate func(*validator.Validator, string)
		valid    []string
		invalid  []string
	}{
		{
			"display name", ValidateDisplayName,
			[]string{"Test Player", "Zoë", "名前", "systematic"},
			[]string{"", "   ", "ab", "a\x00bc", "a\nbc", "a\u2028bc", "system", "SYSTEM", " System ", "sys\u200btem", strings.Repeat("a", 61)},
		},
		{
			"handle", Validatehandle,
			[]string{"alice", "Alice_1.x-y"},
			[]string{"", "ab", "al ice", "al\x00ice", "alice\n", "álice", "a/b", strings.Repeat("a", 61)},
		},
		{
			"email", ValidateEmail,
			[]string{"alice@example.com"},
			[]string{"", "alice", "al\x00ice@example.com", "alice@example.com\n", strings.Repeat("a", 243) + "@example.com"},
		},
		{
			"avatar URL", ValidateAvatarURL,
			[]string{"", "https://example.com/a.png"},
			[]string{
				"http://example.com/a.png", "javascript:alert(1)", "/a.png", "https://", "https://:443/a",
				"https://user:pass@example.com/", "https://example.com/\x00",
				"https://example.com/" + strings.Repeat("a", 2048),
			},
		},
	}
	for _, test := range tests {
		for _, value := range test.valid {
			v := validator.New()
			if test.validate(v, value); !v.Valid() {
				t.Errorf("%s %q: unexpected errors %v", test.name, value, v.Errors)
			}
		}
		for _, value := range test.invalid {
			v := validator.New()
			if test.validate(v, value); v.Valid() {
				t.Errorf("%s %q: expected an error", test.name, value)
			}
		}
	}
}

func TestContentValidationRejectsControlCharacters(t *testing.T) {
	avatarURL := "https://example.com/\x00"
	checks := map[string]func(*validator.Validator){
		"pack name": func(v *validator.Validator) {
			ValidateWordPack(v, &WordPack{Name: "a\x00", Slug: "a"})
		},
		"pack description": func(v *validator.Validator) {
			ValidateWordPack(v, &WordPack{Name: "a", Slug: "a", Description: "a\x00"})
		},
		"word": func(v *validator.Validator) {
			ValidateWord(v, &Word{WordPackID: uuid.New(), Text: "a\nb", Difficulty: "easy"})
		},
		"bot name": func(v *validator.Validator) {
			ValidateBotProfile(v, &BotProfile{Name: "a\x00", Difficulty: "easy", BehaviorStyle: "a"})
		},
		"reserved bot name": func(v *validator.Validator) {
			ValidateBotProfile(v, &BotProfile{Name: "System", Difficulty: "easy", BehaviorStyle: "a"})
		},
		"bot style": func(v *validator.Validator) {
			ValidateBotProfile(v, &BotProfile{Name: "a", Difficulty: "easy", BehaviorStyle: "a\x00"})
		},
		"bot avatar": func(v *validator.Validator) {
			ValidateBotProfile(v, &BotProfile{Name: "a", Difficulty: "easy", BehaviorStyle: "a", AvatarURL: &avatarURL})
		},
	}
	for name, check := range checks {
		v := validator.New()
		if check(v); len(v.Errors) != 1 {
			t.Errorf("%s: expected one error, got %v", name, v.Errors)
		}
	}

	v := validator.New()
	ValidateWordPack(v, &WordPack{Name: "a", Slug: "a", Description: "line one\r\nline two"})
	if !v.Valid() {
		t.Errorf("multi-line description: unexpected errors %v", v.Errors)
	}
}
