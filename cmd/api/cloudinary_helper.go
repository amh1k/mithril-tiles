package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"time"

	"github.com/cloudinary/cloudinary-go/v2"
	"github.com/cloudinary/cloudinary-go/v2/api"
	"github.com/cloudinary/cloudinary-go/v2/api/uploader"
	"github.com/google/uuid"
)

const (
	maxAvatarRequestSize = 5 << 20
	// avatarUploadTimeout leaves time to answer within the server's write timeout.
	avatarUploadTimeout = 8 * time.Second
)

var avatarContentTypes = []string{"image/png", "image/jpeg", "image/webp"}

// avatarUploader stores an image and returns its public https URL.
type avatarUploader interface {
	Upload(ctx context.Context, image io.Reader, publicID string) (string, error)
}

type cloudinaryUploader struct {
	client *cloudinary.Cloudinary
}

// newAvatarUploader returns nil when Cloudinary is not configured.
func newAvatarUploader(cfg config) (avatarUploader, error) {
	settings := cfg.cloudinary
	if settings.cloudName == "" || settings.apiKey == "" || settings.apiSecret == "" {
		return nil, nil
	}
	client, err := cloudinary.NewFromParams(settings.cloudName, settings.apiKey, settings.apiSecret)
	if err != nil {
		return nil, fmt.Errorf("configure Cloudinary: %w", err)
	}
	return cloudinaryUploader{client: client}, nil
}

func (u cloudinaryUploader) Upload(ctx context.Context, image io.Reader, publicID string) (string, error) {
	result, err := u.client.Upload.Upload(ctx, image, uploader.UploadParams{
		PublicID:       publicID,
		ResourceType:   "image",
		AllowedFormats: api.CldAPIArray{"png", "jpg", "webp"},
		Overwrite:      api.Bool(false),
	})
	if err != nil {
		return "", err
	}
	return uploadedURL(result)
}

// uploadedURL finds rejected uploads, which the SDK does not report as errors.
func uploadedURL(result *uploader.UploadResult) (string, error) {
	switch {
	case result == nil:
		return "", errors.New("Cloudinary returned no result")
	case result.Error.Message != "":
		return "", fmt.Errorf("Cloudinary rejected the upload: %s", result.Error.Message)
	case result.SecureURL == "":
		return "", errors.New("Cloudinary returned no URL")
	}
	return result.SecureURL, nil
}

// newAvatarID never uses the name of the uploaded file, so an upload cannot
// replace another image.
func newAvatarID(userID uuid.UUID) string {
	return fmt.Sprintf("avatars/%s/%s", userID, uuid.New())
}

// isAvatarImage looks at the content, because clients choose the declared type.
// It leaves the file at its start.
func isAvatarImage(file io.ReadSeeker) (bool, error) {
	start := make([]byte, 512)
	n, err := io.ReadFull(file, start)
	if err != nil && !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF) {
		return false, err
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		return false, err
	}
	return slices.Contains(avatarContentTypes, http.DetectContentType(start[:n])), nil
}
