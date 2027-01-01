import { useEffect, useState } from 'react';
import type { ObjectStoragePort } from '@guara/core/ports';

export interface AssetPreviewImageProps {
  readonly objectStorage: ObjectStoragePort;
  readonly objectKey: string;
  readonly alt: string;
  readonly className?: string;
}

export function AssetPreviewImage({
  objectStorage,
  objectKey,
  alt,
  className,
}: AssetPreviewImageProps) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;

    void objectStorage.get(objectKey).then((result) => {
      if (!active || !result) {
        return;
      }
      const copy = new Uint8Array(result.data.byteLength);
      copy.set(result.data);
      createdUrl = URL.createObjectURL(new Blob([copy], { type: 'image/webp' }));
      setUrl(createdUrl);
    });

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [objectStorage, objectKey]);

  if (!url) {
    return null;
  }

  return <img src={url} alt={alt} className={className} />;
}
