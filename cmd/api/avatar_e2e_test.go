package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/cloudinary/cloudinary-go/v2/api"
	"github.com/cloudinary/cloudinary-go/v2/api/uploader"
)

type fakeUploader struct {
	err       error
	publicIDs []string
	received  []byte
}

func (f *fakeUploader) Upload(_ context.Context, image io.Reader, publicID string) (string, error) {
	if f.err != nil {
		return "", f.err
	}
	f.publicIDs = append(f.publicIDs, publicID)
	f.received, _ = io.ReadAll(image)
	return "https://images.example.com/" + publicID, nil
}

func TestUploadAvatar(t *testing.T) {
	app, unconfigured := NewTestApplicationE2E(t)
	user, token := newTestUser(t, app, "alice")

	upload := func(serverURL string, content []byte) int {
		t.Helper()
		var body bytes.Buffer
		form := multipart.NewWriter(&body)
		part, err := form.CreateFormFile("avatar", "victim.png")
		if err != nil {
			t.Fatal(err)
		}
		part.Write(content)
		form.Close()
		request, err := http.NewRequest(http.MethodPatch, serverURL+"/v1/users/avatar", &body)
		if err != nil {
			t.Fatal(err)
		}
		request.Header.Set("Content-Type", form.FormDataContentType())
		request.Header.Set("Authorization", "Bearer "+token)
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		var result map[string]any
		if err := json.NewDecoder(response.Body).Decode(&result); err != nil {
			t.Fatal(err)
		}
		return response.StatusCode
	}
	storedURL := func() string {
		t.Helper()
		stored, err := app.models.Users.Get(user.ID)
		if err != nil {
			t.Fatal(err)
		}
		return stored.AvatarURL
	}

	png := append([]byte("\x89PNG\r\n\x1a\n"), bytes.Repeat([]byte{1}, 2000)...)
	if got := upload(unconfigured.URL, png); got != http.StatusServiceUnavailable {
		t.Fatalf("not configured: got %d", got)
	}

	fake := &fakeUploader{}
	app.avatarUploader = fake
	server := httptest.NewServer(app.routes())
	defer server.Close()

	for name, content := range map[string][]byte{
		"empty": nil,
		"html":  []byte("<html><script>alert(1)</script>"),
		"svg":   []byte(`<svg xmlns="http://www.w3.org/2000/svg"></svg>`),
		"gif":   []byte("GIF89a......"),
	} {
		if got := upload(server.URL, content); got != http.StatusUnprocessableEntity {
			t.Errorf("%s: got %d", name, got)
		}
	}
	if len(fake.publicIDs) != 0 {
		t.Fatal("a refused file was uploaded")
	}

	for range 2 {
		if got := upload(server.URL, png); got != http.StatusOK {
			t.Fatalf("PNG: got %d", got)
		}
	}
	if !bytes.Equal(fake.received, png) {
		t.Fatal("the uploaded image is incomplete")
	}
	for _, publicID := range fake.publicIDs {
		if !strings.HasPrefix(publicID, "avatars/"+user.ID.String()+"/") || strings.Contains(publicID, "victim") {
			t.Fatalf("unexpected public ID %q", publicID)
		}
	}
	if fake.publicIDs[0] == fake.publicIDs[1] {
		t.Fatal("two uploads share a public ID")
	}

	before := storedURL()
	if before == "" {
		t.Fatal("the avatar was not stored")
	}
	fake.err = errors.New("rejected")
	if got := upload(server.URL, png); got != http.StatusInternalServerError {
		t.Fatalf("failed upload: got %d", got)
	}
	if storedURL() != before {
		t.Fatal("a failed upload changed the avatar")
	}
}

func TestUploadedURL(t *testing.T) {
	if _, err := uploadedURL(&uploader.UploadResult{Error: api.ErrorResp{Message: "Invalid image"}}); err == nil {
		t.Error("expected a rejected upload to be an error")
	}
	if _, err := uploadedURL(&uploader.UploadResult{}); err == nil {
		t.Error("expected a missing URL to be an error")
	}
	got, err := uploadedURL(&uploader.UploadResult{SecureURL: "https://example.com/a.png"})
	if err != nil || got != "https://example.com/a.png" {
		t.Errorf("got %q, %v", got, err)
	}
}
