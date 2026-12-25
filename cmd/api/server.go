package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

const (
	serverWriteTimeout = 10 * time.Second
	shutdownTimeout    = 8 * time.Second
	// staleGameAge is far longer than a game can last, so that games of another
	// running server are left alone.
	staleGameAge = 15 * time.Minute
)

func (app *application) serve() error {
	listener, err := net.Listen("tcp", fmt.Sprintf(":%d", app.config.port))
	if err != nil {
		return err
	}
	quit := make(chan os.Signal, 2)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	defer signal.Stop(quit)
	return app.serveUntil(listener, quit)
}

// serveUntil serves requests until the first signal, then shuts down in an
// orderly way. A second signal ends the process at once.
func (app *application) serveUntil(listener net.Listener, quit <-chan os.Signal) error {
	srv := &http.Server{
		Handler:      app.routes(),
		IdleTimeout:  time.Minute,
		ReadTimeout:  5 * time.Second,
		WriteTimeout: serverWriteTimeout,
		ErrorLog:     slog.NewLogLogger(app.logger.Handler(), slog.LevelError),
	}
	app.logger.Info("starting server", "addr", listener.Addr().String(), "env", app.config.env)
	maintenanceCtx, stopMaintenance := context.WithCancel(context.Background())
	// The caller closes the database pool next, so do not leave this running.
	defer app.wg.Wait()
	defer stopMaintenance()
	app.startMaintenance(maintenanceCtx)
	served := make(chan error, 1)
	go func() { served <- srv.Serve(listener) }()

	select {
	case err := <-served:
		return err
	case received := <-quit:
		app.logger.Info("shutting down", "signal", received.String())
	}
	stopMaintenance()
	finished := make(chan struct{})
	defer close(finished)
	go func() {
		select {
		case <-quit:
			app.logger.Warn("second signal, exiting now")
			os.Exit(1)
		case <-finished:
		}
	}()

	ctx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
	defer cancel()
	// Shutdown stops accepting at once and then waits for running requests. It
	// does not know about WebSockets, which the room manager closes meanwhile.
	requests := make(chan error, 1)
	go func() { requests <- srv.Shutdown(ctx) }()
	err := errors.Join(app.roomManager.Shutdown(ctx), <-requests)
	if err != nil {
		return fmt.Errorf("shut down: %w", err)
	}
	app.logger.Info("stopped server")
	return nil
}

func (app *application) abandonStaleGames(parent context.Context) {
	ctx, cancel := context.WithTimeout(parent, 10*time.Second)
	defer cancel()
	abandoned, err := app.models.Games.AbandonStaleGames(ctx, staleGameAge)
	if err != nil {
		if parent.Err() != nil {
			return // interrupted by a shutdown
		}
		app.logger.Error("could not abandon stale games", "error", err)
		return
	}
	if abandoned > 0 {
		app.logger.Info("abandoned stale games", "count", abandoned)
	}
}
