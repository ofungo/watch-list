// Cloudinary Unsigned Upload + client-side image compression fallback
// Works seamlessly on mobile camera/gallery & desktop drag-and-drop

export async function compressImageFile(file, maxDim = 900, quality = 0.84) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, width, height);

      canvas.toBlob(
        (blob) => {
          if (!blob) {
            reject(new Error("Image compression failed"));
            return;
          }
          const reader = new FileReader();
          reader.onloadend = () => {
            resolve({ blob, dataUrl: reader.result, width, height });
          };
          reader.readAsDataURL(blob);
        },
        "image/webp",
        quality
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not read image file"));
    };
    img.src = url;
  });
}

export function isCloudinaryConfigured(settings) {
  return Boolean(
    settings &&
    String(settings.cloudinaryCloudName || "").trim() &&
    String(settings.cloudinaryUploadPreset || "").trim()
  );
}

export async function uploadWatchPhoto(file, settings, onStatus) {
  const notify = (msg) => typeof onStatus === "function" && onStatus(msg);

  // If Cloudinary is configured, upload directly to Cloudinary via unsigned preset
  if (isCloudinaryConfigured(settings)) {
    notify("Optimizing photo...");
    const { blob } = await compressImageFile(file, 1200, 0.88);
    const cloudName = settings.cloudinaryCloudName.trim();
    const preset = settings.cloudinaryUploadPreset.trim();
    const folder = (settings.cloudinaryFolder || "watch-list").trim();

    notify("Uploading to Cloudinary...");
    const formData = new FormData();
    formData.append("file", blob, `watch_${Date.now()}.webp`);
    formData.append("upload_preset", preset);
    if (folder) formData.append("folder", folder);

    const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`, {
      method: "POST",
      body: formData
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error?.message || `Cloudinary upload failed (${res.status})`);
    }
    return {
      url: data.secure_url,
      publicId: data.public_id,
      provider: "cloudinary"
    };
  }

  // Fallback: compress to compact WebP data URL so uploads still work before Cloudinary is set up
  notify("Compressing photo (local WebP fallback — configure Cloudinary in Settings for CDN URLs)...");
  const { dataUrl } = await compressImageFile(file, 640, 0.78);
  return {
    url: dataUrl,
    publicId: "",
    provider: "inline-webp"
  };
}

// Optimize Cloudinary URLs for crisp fast thumbnails vs large lightbox view
export function getPhotoUrl(url, variant = "thumb") {
  if (!url) return "";
  if (url.includes("res.cloudinary.com") && url.includes("/image/upload/")) {
    const transform =
      variant === "thumb"
        ? "c_limit,w_260,h_260,f_auto,q_auto"
        : variant === "label"
          ? "c_limit,w_400,h_400,f_auto,q_auto"
          : "c_limit,w_1400,h_1400,f_auto,q_auto";
    return url.replace("/image/upload/", `/image/upload/${transform}/`);
  }
  return url;
}
