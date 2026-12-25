package main

import (
	"context"
	"net/http"
	"time"
)

func (app *application) getGameFinalScoresByGameId(w http.ResponseWriter, r *http.Request) {
	id, err := app.readIDParam(r)
	if err != nil {
		app.badRequestResponse(w, r, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	gameFinalScore, err := app.models.GameFinalScores.GetAllForGame(ctx, id)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	err = app.writeJSON(w, http.StatusOK, envelope{"game-final-score": gameFinalScore}, nil)
	if err != nil {
		app.serverErrorResponse(w, r, err)
	}
}
