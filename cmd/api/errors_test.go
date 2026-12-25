package main

import (
	"bytes"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestLogErrorOmitsQueryString(t *testing.T) {
	var logs bytes.Buffer
	app := &application{logger: slog.New(slog.NewTextHandler(&logs, nil))}

	request := httptest.NewRequest(http.MethodGet, "/v1/rooms/ROOM1/ws?ticket=private-value", nil)
	app.serverErrorResponse(httptest.NewRecorder(), request, errors.New("database unavailable"))

	if strings.Contains(logs.String(), "private-value") {
		t.Fatalf("log contains the query string: %s", logs.String())
	}
	if !strings.Contains(logs.String(), "/v1/rooms/ROOM1/ws") {
		t.Fatalf("log does not contain the path: %s", logs.String())
	}
}

func TestRecoverPanicLogsStackTrace(t *testing.T) {
	var logs bytes.Buffer
	app := &application{logger: slog.New(slog.NewTextHandler(&logs, nil))}
	handler := app.recoverPanic(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		panicForStackTraceTest()
	}))

	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/", nil))

	if response.Code != http.StatusInternalServerError {
		t.Fatalf("expected 500, got %d", response.Code)
	}
	if !strings.Contains(logs.String(), "panicForStackTraceTest") {
		t.Fatalf("log does not contain the panicking function: %s", logs.String())
	}
}

func panicForStackTraceTest() {
	panic("boom")
}
