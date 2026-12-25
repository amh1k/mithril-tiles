package main

import (
	"net/http"
	"testing"
)

func TestDeleteSession(t *testing.T) {
	_, server := NewTestApplicationE2E(t)
	const session = "/v1/session"
	first := call(t, server.URL, http.MethodPost, "/v1/users/register", "", registration("alice", "alice@example.com"), http.StatusCreated)
	second := call(t, server.URL, http.MethodPost, "/v1/users/login", "", credentials("alice@example.com", testPassword), http.StatusCreated)
	guest := call(t, server.URL, http.MethodPost, "/v1/guest-sessions", "", map[string]string{"display_name": "Guest"}, http.StatusCreated)

	for _, token := range []string{first.Token.Plaintext, guest.Token.Plaintext} {
		call(t, server.URL, http.MethodDelete, session, token, nil, http.StatusNoContent)
		call(t, server.URL, http.MethodGet, session, token, nil, http.StatusUnauthorized)
		call(t, server.URL, http.MethodDelete, session, token, nil, http.StatusUnauthorized)
	}
	call(t, server.URL, http.MethodDelete, session, "", nil, http.StatusUnauthorized)
	call(t, server.URL, http.MethodGet, session, second.Token.Plaintext, nil, http.StatusOK)
}
