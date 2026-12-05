import { useState } from 'react';
import { ZoomIn } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/overlays';

interface DiagramImageProps {
  imageId?: string | null;
  localDataUrl?: string | null;
  alt?: string | null;
  className?: string;
}

export function DiagramImage({
  imageId,
  localDataUrl,
  alt,
  className = '',
}: DiagramImageProps) {
  const [zoomOpen, setZoomOpen] = useState(false);

  const src = localDataUrl
    ? localDataUrl
    : imageId
      ? `/api/media/${imageId}?w=960`
      : null;

  if (!src) return null;

  const srcSet =
    !localDataUrl && imageId
      ? `/api/media/${imageId}?w=480 480w, /api/media/${imageId}?w=960 960w, /api/media/${imageId}?w=1440 1440w`
      : undefined;

  return (
    <>
      <div
        className={`relative group rounded-[10px] border border-border bg-white dark:bg-surface-2 overflow-hidden ${className}`}
      >
        <img
          src={src}
          srcSet={srcSet}
          sizes="(max-width: 768px) 100vw, 680px"
          alt={alt || 'Technical diagram illustration'}
          loading="lazy"
          decoding="async"
          className="w-full max-h-[220px] sm:max-h-[340px] object-contain p-1.5 sm:p-2"
        />
        <button
          type="button"
          onClick={() => setZoomOpen(true)}
          aria-label="Enlarge technical diagram"
          className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-pill border border-border bg-surface/90 px-2 sm:px-2.5 py-0.5 sm:py-1 text-[11px] sm:text-[12px] font-medium text-text shadow-sm hover:bg-surface cursor-pointer"
        >
          <ZoomIn className="h-3.5 w-3.5" strokeWidth={1.75} />
          <span>Zoom</span>
        </button>
      </div>

      <Dialog open={zoomOpen} onOpenChange={setZoomOpen}>
        <DialogContent className="max-w-4xl">
          <DialogTitle>Diagram Preview</DialogTitle>
          <DialogDescription>
            {alt || 'High-resolution view of attached technical diagram'}
          </DialogDescription>
          <div className="mt-3 rounded-[10px] border border-border bg-white dark:bg-surface-2 p-2 max-h-[75vh] overflow-auto">
            <img
              src={localDataUrl || `/api/media/${imageId}?w=1440`}
              alt={alt || 'Technical diagram illustration'}
              className="w-full h-auto object-contain"
            />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
