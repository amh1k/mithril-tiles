package main

import (
	"net/http"
	"testing"
)

func TestHealthAndReadiness(t *testing.T) {
	app, server := NewTestApplicationE2E(t)
	call(t, server.URL, http.MethodGet, "/v1/healthcheck", "", nil, http.StatusOK)
	call(t, server.URL, http.MethodGet, "/v1/readiness", "", nil, http.StatusOK)

	app.models.Users.DB.Close()
	call(t, server.URL, http.MethodGet, "/v1/healthcheck", "", nil, http.StatusOK)
	call(t, server.URL, http.MethodGet, "/v1/readiness", "", nil, http.StatusServiceUnavailable)
}
