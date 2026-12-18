import React, { useEffect, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';

interface ExplainerFrameProps {
  /** URL of the explainer file under /wiki-assets, without a fragment. */
  src: string;
  /** Which animation to show; empty shows the whole page. */
  scene: string;
  title: string;
  theme: 'light' | 'dark';
}

/**
 * One animation from an explainer file, played inside a note.
 * The file's script runs in a sandbox without `allow-same-origin`: it cannot read this app's
 * storage or call its API as the app, and the server's policy for the file also turns off the
 * network. Only two things are accepted back from it: a height for the frame, and whether the
 * plate shows a caption of its own (then the description under the frame would say it twice).
 */
export const ExplainerFrame: React.FC<ExplainerFrameProps> = ({ src, scene, title, theme }) => {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  const [captioned, setCaptioned] = useState(false);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!frameRef.current || event.source !== frameRef.current.contentWindow) return;
      const data = event.data as { type?: unknown; height?: unknown; caption?: unknown } | null;
      if (!data || data.type !== 'mdtool-explainer') return;
      if (typeof data.height !== 'number' || !Number.isFinite(data.height)) return;
      setHeight(Math.min(Math.max(Math.round(data.height), 80), 2400));
      setCaptioned(data.caption === true);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  return (
    <figure className="explainer-embed">
      <iframe
        ref={frameRef}
        src={`${src}#${scene ? `${scene}&` : ''}theme=${theme}`}
        title={title}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        loading="lazy"
        className={scene ? undefined : 'explainer-embed-page'}
        style={height ? { height, aspectRatio: 'auto' } : undefined}
      />
      <figcaption>
        {!captioned && <span>{title}</span>}
        <a href={src} target="_blank" rel="noreferrer" title="在新标签页打开这份图解的完整页面">
          <ExternalLink size={12} />
          <span>打开整页</span>
        </a>
      </figcaption>
    </figure>
  );
};
