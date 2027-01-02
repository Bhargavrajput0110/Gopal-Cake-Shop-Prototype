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
 * Compress large smartphone camera images in-browser before uploading to Cloudinary
 * so 8–30MB mobile photos upload fast on 4G and never fail size limits.
 */
async function compressImageIfNeeded(file: File): Promise<File | Blob> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif' || file.size <= 1.2 * 1024 * 1024) {
    return file;
  }
  try {
    const bitmap = await createImageBitmap(file);
    const maxDim = 1600;
    let { width, height } = bitmap;
    if (width > maxDim || height > maxDim) {
      const scale = Math.min(maxDim / width, maxDim / height);
      width = Math.round(width * scale);
      height = Math.round(height * scale);
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.85)
    );
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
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

    const MAX_FILE_SIZE = 30 * 1024 * 1024; // 30MB raw limit (auto-compressed in-browser before upload)
    const oversizedFiles = files.filter(f => f.size > MAX_FILE_SIZE);
    if (oversizedFiles.length > 0) {
      setErrorMsg(`Image size too large. Each image must be under 30MB.`);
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
        const uploadPayload = await compressImageIfNeeded(file);
        let uploadedUrl: string | null = null;
        let lastErr = "Failed to upload an image.";

        for (let attempt = 1; attempt <= 2 && !uploadedUrl; attempt++) {
          try {
            const formData = new FormData();
            formData.append('file', uploadPayload, file.name || 'cake-photo.jpg');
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
