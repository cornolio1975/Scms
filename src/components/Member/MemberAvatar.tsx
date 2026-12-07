'use client';

import { useState } from 'react';

export function karateAvatar(gender?: string | null) {
  switch (gender?.trim().toLowerCase()) {
    case 'male': return '/karate-member-male.webp';
    case 'female': return '/karate-member-female.webp';
    default: return '/karate-member-avatar.webp';
  }
}

export default function MemberAvatar({ gender, src, className = '', alt = '' }: {
  gender?: string | null;
  src?: string | null;
  className?: string;
  alt?: string;
}) {
  const [failedSource, setFailedSource] = useState<string>();
  const original = src?.trim();
  const hasPhoto = Boolean(original && original !== failedSource);
  const fallback = karateAvatar(gender);
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={hasPhoto ? original : fallback}
      alt={alt ? (hasPhoto ? alt : 'Temporary karate avatar') : ''}
      className={`inline-block shrink-0 bg-sky-50 object-cover ${className}`}
      onError={hasPhoto ? () => setFailedSource(original) : undefined}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
    />
  );
}
