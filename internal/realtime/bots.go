package realtime

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"mithrilTiles.abdulmoiz.net/internal/data"
)

var (
	ErrOnlyHostCanManageBots = errors.New("only the room host can add or remove bots")
	ErrBotsLocked            = errors.New("bots can only be added or removed before the game starts")
	ErrBotUnavailable        = errors.New("this bot does not exist or is not active")
	ErrBotAlreadyInRoom      = errors.New("this bot is already in the room")
	ErrBotNotInRoom          = errors.New("this bot is not in the room")
	ErrNameInUse             = errors.New("somebody in the room already has the name of this bot")
)

func (r *Room) AddBot(ctx context.Context, requestedBy uuid.UUID, profile data.BotProfile) error {
	command := AddBotCommand{RequestedBy: requestedBy, Profile: profile, Result: make(chan error, 1)}
	if err := deliver(ctx, r, r.addBot, command); err != nil {
		return err
	}
	return r.awaitResult(ctx, command.Result)
}

func (r *Room) RemoveBot(ctx context.Context, requestedBy, botID uuid.UUID) error {
	command := RemoveBotCommand{RequestedBy: requestedBy, BotID: botID, Result: make(chan error, 1)}
	if err := deliver(ctx, r, r.removeBot, command); err != nil {
		return err
	}
	return r.awaitResult(ctx, command.Result)
}

func (r *Room) awaitResult(ctx context.Context, result <-chan error) error {
	select {
	case err := <-result:
		return err
	case <-ctx.Done():
		return ctx.Err()
	case <-r.done:
		return ErrRoomClosed
	}
}
