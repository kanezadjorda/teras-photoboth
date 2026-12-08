// Konfigurasi Web Galeri Publik.
// Foto diambil lewat /r2/... (fungsi Vercel api/photo.js yang membaca bucket R2 secara privat),
// jadi URL publik r2.dev tidak diperlukan lagi. Isi hanya bila ingin fallback langsung ke URL publik.
window.__GALLERY_CONFIG__ = {
  r2PublicUrl: ""
};
