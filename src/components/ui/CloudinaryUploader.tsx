"use client";

import React, { useState, useRef, useEffect } from 'react';
import { CloudPlus, CloseSquare, Refresh2, Gallery } from "iconsax-react";
import Image from 'next/image';
import { motion, AnimatePresence } from 'framer-motion';

interface CloudinaryUploaderProps {
  onUploadSuccess: (urls: string[]) => void;
  onUploadingChange?: (uploading: boolean) => void;
  maxFiles?: number;
  folder?: string;
  label?: string;
  existingImages?: string[];
}

/**
 * Decode an image File into an ImageBitmap or HTMLImageElement (works on all iOS/Android/desktop browsers).
 */
async function decodeImageFile(file: File): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; cleanup: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fall back to HTMLImageElement below (e.g. Safari edge cases)
    }
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new window.Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image'));
      el.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

/**
 * Compress ANY size image to the smallest possible high-quality file (~150-450 KB)
 * before uploading to Cloudinary so clients can upload photos of ANY size with zero errors.
 */
async function compressImageIfNeeded(file: File): Promise<{ blob: Blob; filename: string }> {
  const baseName = (file.name || 'cake-photo').replace(/\.[^.]+$/, '');
  if (!file.type.startsWith('image/') || file.type === 'image/gif' || file.size <= 300 * 1024) {
    return { blob: file, filename: file.name || `${baseName}.jpg` };
  }

  let decoded: Awaited<ReturnType<typeof decodeImageFile>> | null = null;
  try {
    decoded = await decodeImageFile(file);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return { blob: file, filename: file.name || `${baseName}.jpg` };

    // Try WebP first (30-40% smaller at same visual quality), fallback to JPEG
    const supportsWebp = canvas.toDataURL('image/webp').startsWith('data:image/webp');
    const mimeType = supportsWebp ? 'image/webp' : 'image/jpeg';
    const ext = supportsWebp ? 'webp' : 'jpg';

    const attempts = [
      { maxDim: 1400, quality: 0.82 },
      { maxDim: 1400, quality: 0.72 },
      { maxDim: 1100, quality: 0.70 },
      { maxDim: 960, quality: 0.65 },
    ];

    let bestBlob: Blob | null = null;
    for (const { maxDim, quality } of attempts) {
      let width = decoded.width;
      let height = decoded.height;
      if (width > maxDim || height > maxDim) {
        const scale = Math.min(maxDim / width, maxDim / height);
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));
      }
      canvas.width = width;
      canvas.height = height;
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      decoded.draw(ctx, width, height);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, mimeType, quality)
      );
      if (!blob) continue;
      bestBlob = blob;
      // Stop as soon as it's comfortably under 450 KB with high quality
      if (blob.size <= 450 * 1024) break;
    }

    if (bestBlob && (bestBlob.size < file.size || file.size > 5 * 1024 * 1024)) {
      return { blob: bestBlob, filename: `${baseName}.${ext}` };
    }
    return { blob: file, filename: file.name || `${baseName}.jpg` };
  } catch {
    return { blob: file, filename: file.name || `${baseName}.jpg` };
  } finally {
    decoded?.cleanup();
  }
}

/** Pre-verify that the uploaded Cloudinary URL actually loads in the browser before unlocking submit. */
function verifyImageLoads(url: string, timeoutMs = 8000): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') return resolve(true);
    const img = new window.Image();
    const timer = setTimeout(() => resolve(true), timeoutMs);
    img.onload = () => { clearTimeout(timer); resolve(true); };
    img.onerror = () => { clearTimeout(timer); resolve(false); };
    img.src = url;
  });
}

/**
 * Automatically injects Cloudinary modern performance transformations:
 * - f_auto: Delivers AVIF or WebP depending on browser support (60-80% smaller).
 * - q_auto: Intelligent compression matching human visual perception without blur.
 * - c_limit,w_1200: Caps max width at 1200px (retina-ready) so raw 4000px smartphone photos don't bloat the site.
 */
export function optimizeCloudinaryUrl(url: string, maxWidth = 1200): string {
  if (!url || typeof url !== 'string' || !url.includes('/upload/')) return url;
  if (url.includes('f_auto') || url.includes('q_auto')) return url;
  return url.replace('/upload/', `/upload/f_auto,q_auto,c_limit,w_${maxWidth}/`);
}

export default function CloudinaryUploader({
  onUploadSuccess,
  onUploadingChange,
  maxFiles = 5,
  folder = 'gopal-cakes/misc',
  label = 'Upload Images',
  existingImages = []
}: CloudinaryUploaderProps) {
  const [isUploading, setIsUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewUrls, setPreviewUrls] = useState<string[]>(existingImages);
  const previewUrlsRef = useRef<string[]>(existingImages);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [loadingText, setLoadingText] = useState("Preparing image...");

  useEffect(() => {
    const normalized = existingImages.map(url => optimizeCloudinaryUrl(url, 1200));
    previewUrlsRef.current = normalized;
    setPreviewUrls(normalized);
  }, [JSON.stringify(existingImages)]);

  useEffect(() => {
    if (!isUploading) return;
    const messages = [
      "Sprinkling some sugar...",
      "Whipping the frosting...",
      "Baking the pixels...",
      "Prepping for edible print...",
      "Almost done..."
    ];
    let i = 0;
    const interval = setInterval(() => {
      i = (i + 1) % messages.length;
      setLoadingText(messages[i]);
    }, 2500);
    return () => clearInterval(interval);
  }, [isUploading]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;

    setErrorMsg(null);
    const files = Array.from(e.target.files);

    if (previewUrls.length + files.length > maxFiles) {
      setErrorMsg(`You can only upload up to ${maxFiles} images here.`);
      return;
    }

    setIsUploading(true);
    onUploadingChange?.(true);
    const newUrls: string[] = [];

    const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
    const uploadPreset = process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET;

    if (!cloudName || !uploadPreset) {
      setErrorMsg("Cloudinary credentials are missing in the environment!");
      setIsUploading(false);
      onUploadingChange?.(false);
      return;
    }

    try {
      for (const file of files) {
        setLoadingText("Optimizing photo size...");
        const { blob: uploadPayload, filename: uploadName } = await compressImageIfNeeded(file);
        setLoadingText("Uploading photo...");
        let uploadedUrl: string | null = null;
        let lastErr = "Failed to upload an image.";

        for (let attempt = 1; attempt <= 2 && !uploadedUrl; attempt++) {
          try {
            const formData = new FormData();
            formData.append('file', uploadPayload, uploadName);
            formData.append('upload_preset', uploadPreset);
            formData.append('folder', folder);

            const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
              method: 'POST',
              body: formData,
            });

            const data = await res.json();
            if (data.secure_url) {
              uploadedUrl = optimizeCloudinaryUrl(data.secure_url, 1200);
            } else {
              lastErr = data.error?.message || "Failed to upload an image.";
              console.error(`Cloudinary upload error (attempt ${attempt}):`, data);
            }
          } catch (err: any) {
            lastErr = err?.message || "Network error during upload.";
            if (attempt < 2) await new Promise((r) => setTimeout(r, 800));
          }
        }

        if (uploadedUrl) {
          const loaded = await verifyImageLoads(uploadedUrl);
          if (loaded) {
            newUrls.push(uploadedUrl);
          } else {
            setErrorMsg("Photo uploaded but failed to load preview. Please try uploading again.");
          }
        } else {
          setErrorMsg(lastErr);
        }
      }

      if (newUrls.length > 0) {
        const updatedUrls = [...previewUrlsRef.current, ...newUrls];
        previewUrlsRef.current = updatedUrls;
        setPreviewUrls(updatedUrls);
        onUploadSuccess(updatedUrls);
      }
    } catch (error: any) {
      console.error("Upload failed", error);
      setErrorMsg(error.message || "Upload failed. Please try again.");
    } finally {
      setIsUploading(false);
      onUploadingChange?.(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = ""; // reset
      }
    }
  };

  const removeImage = (indexToRemove: number) => {
    const updatedUrls = previewUrlsRef.current.filter((_, i) => i !== indexToRemove);
    previewUrlsRef.current = updatedUrls;
    setPreviewUrls(updatedUrls);
    onUploadSuccess(updatedUrls);
  };

  return (
    <div className="w-full space-y-3">
      {/* Upload Zone */}
      {previewUrls.length < maxFiles && (
        <div
          onClick={() => fileInputRef.current?.click()}
          className={`relative border-2 border-dashed border-border rounded-xl p-6 flex flex-col items-center justify-center gap-2 cursor-pointer transition-colors bg-secondary/30 hover:bg-secondary/70 min-h-[140px] ${isUploading ? 'pointer-events-none border-primary/40 bg-primary/5' : ''}`}
        >
          <input
            type="file"
            ref={fileInputRef}
            className="hidden"
            multiple={maxFiles > 1}
            accept="image/*"
            onChange={handleFileChange}
          />

          <AnimatePresence mode="wait">
            {isUploading ? (
              <motion.div
                key="uploading"
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                className="flex flex-col items-center justify-center gap-3 w-full"
              >
                <div className="relative">
                  <div className="w-10 h-10 rounded-full border-4 border-primary/20 border-t-primary animate-spin" />
                  <div className="absolute inset-0 flex items-center justify-center">
                    <Gallery color="currentColor" className="w-4 h-4 text-primary animate-pulse" />
                  </div>
                </div>
                <div className="flex flex-col items-center justify-center min-h-[40px]">
                  <motion.p
                    key={loadingText}
                    initial={{ opacity: 0, y: 5 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -5 }}
                    className="text-sm font-bold text-primary text-center"
                  >
                    {loadingText}
                  </motion.p>
                  <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest mt-0.5">Please wait</p>
                </div>
              </motion.div>
            ) : (
              <motion.div
                key="idle"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="flex flex-col items-center justify-center gap-2"
              >
                <CloudPlus color="currentColor" className="w-8 h-8 text-muted-foreground mb-1" />
                <p className="text-sm font-bold text-foreground">{label}</p>
                <p className="text-xs text-muted-foreground font-medium text-center">
                  Max {maxFiles} images · Any phone photo (auto-optimized)
                </p>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* Error Message */}
      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 text-rose-600 px-4 py-3 rounded-xl text-sm font-bold">
          {errorMsg}
        </div>
      )}

      {/* Previews */}
      {previewUrls.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {previewUrls.map((url, i) => (
            <div key={i} className="relative group aspect-square rounded-xl overflow-hidden bg-secondary border border-border">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={url}
                alt={`Preview ${i + 1}`}
                className="w-full h-full object-cover"
                loading="eager"
              />
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); removeImage(i); }}
                className="absolute top-2 right-2 p-1.5 bg-black/60 hover:bg-rose-500/90 text-white rounded-lg backdrop-blur-sm opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-all"
              >
                <CloseSquare color="currentColor" className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
