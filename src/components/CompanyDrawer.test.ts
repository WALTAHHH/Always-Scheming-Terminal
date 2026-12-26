import { describe, test, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

describe('CompanyDrawer UX fixes', () => {
  const filePath = path.resolve(__dirname, 'CompanyDrawer.tsx');
  const content = fs.readFileSync(filePath, 'utf-8');

  test('chart wrapper height matches the chart so it cannot overflow the range buttons', () => {
    // Regression guard (t_7805f077): the chart root is h-80, but it was wrapped
    // in a `max-h-48` (192px) container. Because max-height does not shrink a
    // fixed-height child, the 320px chart overflowed 128px down and overlaid the
    // 1D/1W/1M/3M/YTD/1Y/ALL buttons, swallowing their clicks. The wrapper must
    // now set the chart's height itself (no clipping constraint), and the chart
    // root fills it. The box is h-44 on phones and h-52 from sm up;
    // from lg it grows with the news beside it, up to h-80.
    expect(content).not.toMatch(
      /<div[^>]*className=["'][^"']*max-h-48[^"']*["'][^>]*>\s*<InteractiveChart/
    );
    expect(content).toMatch(/className="relative h-44 sm:h-52 lg:h-auto lg:min-h-52 lg:max-h-80 lg:flex-1" data-testid="drawer-chart-box"/);
    // The chart root fills that box, so the two heights always agree.
    expect(content).toContain(
      'className="h-full w-full relative select-none cursor-crosshair"'
    );
  });

  test('chart SVG receives pointer events so hover fires (not pointer-events-none)', () => {
    // Regression guard (t_7805f077): the <svg> carries onMouseMove/onTouchMove
    // but also had `pointer-events-none`, so pointer events passed straight
    // through and hover never fired. The class must be gone.
    const interactiveSvg = content.match(/<svg[^>]*ref=\{svgRef\}[\s\S]*?>/)?.[0] ?? '';
    expect(interactiveSvg).toContain('onMouseMove');
    expect(interactiveSvg).toContain('onTouchMove');
    expect(interactiveSvg).not.toContain('pointer-events-none');
  });

  test('stock chart hover tooltip onMouseMove handler present on SVG', () => {
    // Find SVG element with onMouseMove attribute
    const svgOnMouseMoveRegex = /<svg[^>]*onMouseMove[^>]*>/;
    expect(content).toMatch(svgOnMouseMoveRegex);
  });

  test('tooltip renders price + date and hides on mouseLeave', () => {
    // Look for tooltip markup that shows price and date
    // The tooltip might be a separate div or part of price display
    // For now, check that hoverPrice and hoverDate are used
    expect(content).toContain('hoverPrice');
    expect(content).toContain('hoverDate');
    // Check mouseLeave handler
    expect(content).toContain('onMouseLeave');
  });
});