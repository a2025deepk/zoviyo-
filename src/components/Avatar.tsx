import React from 'react';
import { getAvatarGradient } from '../types/zoviyo';

interface AvatarProps {
  name: string;
  photoDataUrl?: string;
  avatarColor?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  isOnline?: boolean;
  className?: string;
}

const SIZE_MAP: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'w-8 h-8 text-xs',
  sm: 'w-10 h-10 text-sm',
  md: 'w-12 h-12 text-base',
  lg: 'w-14 h-14 text-lg',
  xl: 'w-20 h-20 text-2xl',
};

const DOT_MAP: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'w-2.5 h-2.5 border-[1.5px]',
  sm: 'w-3 h-3 border-2',
  md: 'w-3.5 h-3.5 border-2',
  lg: 'w-4 h-4 border-2',
  xl: 'w-4 h-4 border-2',
};

export const Avatar: React.FC<AvatarProps> = ({
  name,
  photoDataUrl,
  avatarColor,
  size = 'md',
  isOnline,
  className = '',
}) => {
  const initials = (name || 'Z')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  return (
    <div className={`relative inline-flex shrink-0 ${className}`}>
      {photoDataUrl ? (
        <img
          src={photoDataUrl}
          alt={name}
          referrerPolicy="no-referrer"
          className={`${SIZE_MAP[size]} rounded-full object-cover bg-[#F1ECEA] ring-1 ring-black/5`}
        />
      ) : (
        <div
          className={`${SIZE_MAP[size]} rounded-full bg-gradient-to-br ${getAvatarGradient(
            avatarColor
          )} text-white font-bold flex items-center justify-center select-none`}
        >
          {initials || 'Z'}
        </div>
      )}
      {isOnline && (
        <span
          aria-label="Online"
          className={`absolute bottom-0 right-0 rounded-full bg-[#22C55E] border-white ${DOT_MAP[size]}`}
        />
      )}
    </div>
  );
};
