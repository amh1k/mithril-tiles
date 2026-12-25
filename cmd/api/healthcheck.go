package main

import (
	"context"
	"net/http"
	"time"
)

const readinessTimeout = 2 * time.Second

// healthcheckHandler only says that the process answers. It is public and
// called often, so it touches nothing else and describes nothing.
func (app *application) healthcheckHandler(w http.ResponseWriter, r *http.Request) {
	err := app.writeJSON(w, http.StatusOK, envelope{"status": "available"}, nil)
	if err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// readinessHandler says whether the server can do useful work.
func (app *application) readinessHandler(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), readinessTimeout)
	defer cancel()
	if err := app.models.Ping(ctx); err != nil {
		app.logError(r, err)
		app.errorResponse(w, r, http.StatusServiceUnavailable, "the database is not available")
		return
	}
	err := app.writeJSON(w, http.StatusOK, envelope{"status": "ready"}, nil)
	if err != nil {
		app.serverErrorResponse(w, r, err)
	}
}
