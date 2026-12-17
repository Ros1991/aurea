import type { CSSProperties } from 'react';
import type { Project } from '../types';

export function ProjectDot({ color }: { color: string }) {
  return <span className="dot" style={{ background: color }} aria-hidden="true" />;
}

export function ProjectChip({ project }: { project: Project }) {
  return (
    <span className="chip" style={{ '--c': project.color } as CSSProperties}>
      <ProjectDot color={project.color} />
      <span>{project.name}</span>
    </span>
  );
}
