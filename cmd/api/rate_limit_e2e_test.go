package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"mithrilTiles.abdulmoiz.net/internal/data"
)

func TestExpensiveRoutesAreLimitedPerPerson(t *testing.T) {
	app, _ := NewTestApplicationE2E(t)
	app.config.limiter.enabled = true
	app.requestLimiter = newClientRateLimiter(100, 100)

	newUserToken := func(name string) string {
		user := &data.User{DisplayName: name, Handle: name, Email: name + "@example.com"}
		user.Password.Hash = []byte("unused")
		if err := app.models.Users.Insert(user); err != nil {
			t.Fatal(err)
		}
		token, err := app.models.Tokens.New(user.ID, time.Hour, data.ScopeAuthentication)
		if err != nil {
			t.Fatal(err)
		}
		return token.Plaintext
	}
	first := newUserToken("first-player")
	second := newUserToken("second-player")

	for _, route := range []struct{ method, path string }{
		{http.MethodPatch, "/v1/users/update"},
		{http.MethodPatch, "/v1/users/avatar"},
		{http.MethodDelete, "/v1/users/delete"},
		{http.MethodPost, "/v1/rooms/LIMIT1/start"},
		{http.MethodPost, "/v1/rooms/LIMIT1/ws-ticket"},
		{http.MethodPost, "/v1/rooms/LIMIT1/bots"},
		{http.MethodDelete, "/v1/rooms/LIMIT1/bots"},
	} {
		t.Run(route.method+" "+route.path, func(t *testing.T) {
			app.accountLimiter = newClientRateLimiter(0.001, 1)
			app.roomLimiter = newClientRateLimiter(0.001, 1)
			server := httptest.NewServer(app.routes())
			defer server.Close()

			for i, step := range []struct {
				token   string
				limited bool
			}{{first, false}, {first, true}, {second, false}} {
				response := userRequest(t, server.URL, route.method, route.path, step.token, nil)
				response.Body.Close()
				if limited := response.StatusCode == http.StatusTooManyRequests; limited != step.limited {
					t.Fatalf("request %d: status %d, want limited %t", i, response.StatusCode, step.limited)
				}
			}
		})
	}
}
