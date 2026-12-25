package main

import (
	"context"
	"time"
)

const (
	maintenanceDelay        = time.Minute
	maintenanceInterval     = time.Hour
	maintenanceBatchSize    = 1000
	maintenanceQueryTimeout = 30 * time.Second
)

// startMaintenance cleans up in the background, shortly after the start and then
// every hour, until the context is cancelled. Wait for app.wg after that, and
// before closing the database pool. An interrupted batch is repeated later.
func (app *application) startMaintenance(ctx context.Context) {
	app.wg.Go(func() {
		timer := time.NewTimer(maintenanceDelay)
		defer timer.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-timer.C:
				app.runMaintenance(ctx, maintenanceBatchSize)
				timer.Reset(maintenanceInterval)
			}
		}
	})
}

func (app *application) runMaintenance(ctx context.Context, batchSize int) {
	app.abandonStaleGames(ctx)
	for _, task := range app.models.CleanupTasks() {
		total := int64(0)
		for ctx.Err() == nil {
			batchCtx, cancel := context.WithTimeout(ctx, maintenanceQueryTimeout)
			count, err := task.Run(batchCtx, batchSize)
			cancel()
			if err != nil {
				if ctx.Err() == nil {
					app.logger.Error("maintenance failed", "error", err)
				}
				break
			}
			total += count
			if count < int64(batchSize) {
				break
			}
		}
		if total > 0 {
			app.logger.Info("maintenance finished", "task", task.Name, "rows", total)
		}
	}
}
