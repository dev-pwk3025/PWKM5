import React, { useEffect, useState } from 'react';
import { getAccessToken } from '../services/googleAuth';

interface DriveImageProps {
  src: string;
  driveFileId?: string | null;
  alt: string;
  className?: string;
}

export const DriveImage: React.FC<DriveImageProps> = ({
  src,
  driveFileId,
  alt,
  className = '',
}) => {
  const [resolvedSrc, setResolvedSrc] = useState(src);
  const [triedAuthFetch, setTriedAuthFetch] = useState(false);

  useEffect(() => {
    setResolvedSrc(src);
    setTriedAuthFetch(false);
  }, [src, driveFileId]);

  async function handleImageError() {
    if (!driveFileId || triedAuthFetch) return;
    setTriedAuthFetch(true);
    try {
      const token = await getAccessToken();
      if (!token) return;
      const res = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?alt=media`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) return;
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      setResolvedSrc(objectUrl);
    } catch {
      // Keep original URL if authenticated fetch fails
    }
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={handleImageError}
      className={className}
    />
  );
};
