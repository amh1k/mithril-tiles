package main

import (
	"net/http"
	"strings"

	"mithrilTiles.abdulmoiz.net/internal/data"
	"mithrilTiles.abdulmoiz.net/internal/validator"
)

func (app *application) createGuestSessionHandler(w http.ResponseWriter, r *http.Request) {
	var input struct {
		DisplayName string `json:"display_name"`
	}

	err := app.readJSON(w, r, &input)
	if err != nil {
		app.badRequestResponse(w, r, err)
		return
	}

	input.DisplayName = strings.TrimSpace(input.DisplayName)
	v := validator.New()
	data.ValidateDisplayName(v, input.DisplayName)
	if !v.Valid() {
		app.failedValidationResponse(w, r, v.Errors)
		return
	}

	session := &data.GuestSession{
		DisplayName: input.DisplayName,
	}
	token, err := app.models.GuestSessions.InsertWithToken(session, sessionTTL)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}

	err = app.writeJSON(w, http.StatusCreated, envelope{
		"guest_session":        session,
		"authentication_token": token,
	}, nil)
	if err != nil {
		app.serverErrorResponse(w, r, err)
	}
}
