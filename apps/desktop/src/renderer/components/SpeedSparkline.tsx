import React, { useId } from 'react';
import { formatSpeed, type SpeedSample } from '@novafetch/shared';

interface Props {
  samples: SpeedSample[];
  height?: number;
  className?: string;
}

export const SpeedSparkline: React.FC<Props> = ({ samples, height = 64, className = '' }) => {
  const gradientId = useId();
  const width = 300;
  const data =
    samples.length >= 2
      ? samples
      : samples.length === 1
        ? [samples[0]!, samples[0]!]
        : [{ timestamp: 0, speedBps: 0 }, { timestamp: 1, speedBps: 0 }];
  const maxVal = Math.max(1024, ...data.map((d) => d.speedBps));
  const stepX = width / (data.length - 1);

  const points = data.map((d, i) => {
    const x = i * stepX;
    const y = height - 4 - (d.speedBps / maxVal) * (height - 10);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const linePath = `M ${points.join(' L ')}`;
  const areaPath = `${linePath} L ${width},${height} L 0,${height} Z`;
  const peak = Math.max(0, ...data.map((d) => d.speedBps));

  return (
    <div className={`relative w-full ${className}`}>
      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 mb-1 tabular-nums">
        <span>Real Transfer Speed</span>
        <span>Peak: {formatSpeed(peak)}</span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="w-full rounded-md bg-slate-100/80 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800"
        style={{ height }}
        aria-label="Measured download speed chart"
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#2563eb" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#2563eb" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill={`url(#${gradientId})`} />
        <path d={linePath} fill="none" stroke="#2563eb" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />
      </svg>
    </div>
  );
};
