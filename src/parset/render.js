import * as d3 from 'd3'
// layout only (no DOM, drag or transitions): the chart draws everything itself
import parsetsLayout from 'd3-parsets/layout'
import { linkAreaVertical } from 'd3-link-area'
import { legend, labelsOcclusion } from '@rawgraphs/rawgraphs-core'
import '../d3-styles.js'

// A ribbon (filled shape) between a source and a target category segment.
// tension === 1 gives the straight-sided ribbon from the d3-parsets README;
// tension < 1 bows the two edges into an S-curve (same idea as sankey links,
// rotated 90° since the flow here runs top-to-bottom).
function ribbonPath(tension) {
  return function (d) {
    const s = d.source
    const t = d.target
    const sx = s.category.x + s.x
    const sy = s.y
    const tx = t.category.x + t.x
    const ty = t.y
    if (tension >= 1) {
      return `M${sx},${sy}L${tx},${ty}h${t.dx}L${sx + s.dx},${sy}Z`
    }
    const m0 = tension * sy + (1 - tension) * ty
    const m1 = tension * ty + (1 - tension) * sy
    return `M${sx},${sy}C${sx},${m0} ${tx},${m1} ${tx},${ty}h${t.dx}C${
      tx + t.dx
    },${m1} ${sx + s.dx},${m0} ${sx + s.dx},${sy}Z`
  }
}

// A single stroked centerline (d3.linkVertical()'s fixed bump curve)
// through the middle of the source/target category segments, with
// stroke-width equal to the flow's width — as suggested in d3-parsets'
// own render example for a "line" link style.
const lineLink = d3
  .linkVertical()
  .x((p) => p.category.x + p.x + p.dx / 2)
  .y((p) => p.y)

// A filled band whose edges are offset perpendicular to the centerline
// (d3-link-area), so the visual thickness stays constant where the link is
// steep, instead of the ribbon thinning out as in the two-Bézier shape above.
// Its curvature is the control-point reach (0 = straight, 0.5 = d3.linkVertical's
// bump), which is exactly 1 - tension of the ribbon shape: one shared option.
function areaPath(tension) {
  return linkAreaVertical()
    .x((p) => p.category.x + p.x + p.dx / 2)
    .y((p) => p.y)
    .width((p) => Math.max(0, p.dx))
    .curvature(1 - tension)
}

const sortComparators = {
  name: (a, b) => d3.ascending(a.name, b.name),
  sizeDescending: (a, b) => d3.descending(a.count, b.count),
  sizeAscending: (a, b) => d3.ascending(a.count, b.count),
}

// Builds the categorySort function d3-parsets expects: given a dimension
// (set) name, return a comparator for its categories, or a falsy value to
// leave that set's order untouched. `sortModes` has one entry per mapped
// set column (RAWGraphs "repeatFor: sets" expands the option into an
// array, in the same order as setColumns), so each set can be sorted
// independently. "original" has no comparator: d3-parsets already lists
// the categories of each set in the order they first appear in the dataset.
function makeCategorySort(sortModes, setColumns) {
  return function (dimensionName) {
    const mode = sortModes && sortModes[setColumns.indexOf(dimensionName)]
    return sortComparators[mode]
  }
}

// "Color by set (number)" is 1-based and may fall outside the mapped sets
// (or be empty/NaN while the user types): clamp it to a valid set index.
function colorSetIndex(colorBy, setColumns) {
  const n = Math.round(Number(colorBy))
  return Math.min(
    Math.max(Number.isFinite(n) ? n - 1 : 0, 0),
    setColumns.length - 1
  )
}

// Domain of the color scale, called by RAWGraphs (see "domain" in the
// colorScale option) with the mapped data, the mapping and the current
// options: the categories of the set the ribbons are colored by.
export function colorDomain(data, mapping, visualOptions) {
  const setColumns = (mapping && mapping.sets && mapping.sets.value) || []
  const column =
    setColumns[
      colorSetIndex(visualOptions && visualOptions.colorBy, setColumns)
    ]
  return {
    // the layout names categories with String(value): keep the same keys
    domain:
      column === undefined ? [] : (data || []).map((d) => String(d[column])),
    type: 'string',
  }
}

export function render(
  svgNode,
  data,
  visualOptions,
  mapping,
  originalData,
  styles
) {
  const {
    // artboard
    width,
    height,
    background,
    // margins
    marginTop,
    marginRight,
    marginBottom,
    marginLeft,
    // legend
    showLegend,
    legendWidth,
    // chart
    nodeThickness,
    spacing,
    sortCategoriesBy,
    linkShape,
    tension,
    ribbonOpacity,
    // color
    colorBy,
    colorScale,
    // labels
    showDimensionLabels,
    showCategoryLabels,
    showValues,
  } = visualOptions

  const margin = {
    top: marginTop,
    right: marginRight,
    bottom: marginBottom,
    left: marginLeft,
  }

  const chartWidth = Math.max(0, width - margin.left - margin.right)
  const chartHeight = Math.max(0, height - margin.top - margin.bottom)

  const setColumns = mapping.sets.value

  // d3-parsets rejects negative sizes with a generic RangeError: say what's wrong
  if (data.some((d) => d.__value < 0)) {
    throw new Error('Size values cannot be negative')
  }

  const layout = (dimensions, rows) =>
    parsetsLayout()
      .width(chartWidth)
      .height(chartHeight)
      .spacing(spacing)
      .nodeThickness(nodeThickness)
      .dimensions(dimensions)
      .categorySort(makeCategorySort(sortCategoriesBy, setColumns))
      .value((d) => d.__value)(rows)

  // compute the parallel sets geometry: stacked category bars per set,
  // and the ribbons connecting categories of adjacent sets.
  const { dimensions: psDimensions, links: setLinks } = layout(setColumns, data)

  // d3-parsets splits ribbons by the categories of the sets they have crossed
  // so far, so they can only be colored by the first set. To color by another
  // set, lay out the ribbons again with a hidden leading dimension holding
  // that set's category: bars are the same (they only depend on each set's
  // totals), ribbons now carry the color category from the very first set on.
  const colorIndex = colorSetIndex(colorBy, setColumns)
  let links = setLinks
  if (colorIndex > 0) {
    const colorRows = data.map((d) => ({
      ...d,
      __color: d[setColumns[colorIndex]],
    }))
    const byName = new Map(psDimensions.map((d) => [d.name, d]))
    links = layout(['__color', ...setColumns], colorRows)
      .links.filter((l) => l.source.dimension.name !== '__color')
      .map((l) => {
        // vertical position from the visible bars: the hidden row shifts the others
        const s = byName.get(l.source.dimension.name)
        const t = byName.get(l.target.dimension.name)
        return {
          ...l,
          path: l.path.split('\0').slice(1).join('\0'),
          source: { ...l.source, y: s.y + s.nodeThickness / 2 },
          target: { ...l.target, y: t.y - t.nodeThickness / 2 },
        }
      })
  }

  const svg = d3.select(svgNode)

  // the canvas grows by legendWidth when the legend is shown (it lives in
  // its own reserved strip to the right, so it never overlaps the chart)
  svg
    .append('rect')
    .attr('id', 'background')
    .attr('width', showLegend ? width + legendWidth : width)
    .attr('height', height)
    .attr('fill', background)

  const g = svg
    .append('g')
    .attr('id', 'visualization')
    .attr('transform', `translate(${margin.left},${margin.top})`)

  // ribbons, colored by their category in the "color by" set (the first one by default)
  const linksLayer = g
    .append('g')
    .attr('id', 'links')
    .selectAll('path')
    .data(links)
    .join('path')

  if (linkShape === 'line') {
    linksLayer
      .attr('fill', 'none')
      .attr('stroke', (d) => colorScale(d.rootCategory))
      .attr('stroke-opacity', ribbonOpacity)
      .attr('stroke-width', (d) => Math.max(0, d.source.dx))
      .attr('d', lineLink)
  } else if (linkShape === 'area') {
    linksLayer
      .attr('stroke', 'none')
      .attr('fill', (d) => colorScale(d.rootCategory))
      .attr('fill-opacity', ribbonOpacity)
      .attr('d', areaPath(tension))
  } else {
    linksLayer
      .attr('stroke', 'none')
      .attr('fill', (d) => colorScale(d.rootCategory))
      .attr('fill-opacity', ribbonOpacity)
      .attr('d', ribbonPath(tension))
  }

  linksLayer
    .append('title')
    .text((d) => `${d.path.split('\0').join(' → ')}: ${d.count}`)

  // category bars, one row (dimension) per mapped set
  const dimensionsLayer = g.append('g').attr('id', 'sets')

  const dimensionGroups = dimensionsLayer
    .selectAll('g')
    .data(psDimensions)
    .join('g')
    .attr('class', 'set')

  // each category carries its row's centre and bar thickness. The layout may
  // clamp the thickness we asked for when the plot is short, and the ribbons
  // attach to the clamped bar: always draw with dimension.nodeThickness.
  const categoriesOf = (d) =>
    d.categories.map((c) => ({
      ...c,
      dimensionY: d.y,
      thickness: d.nodeThickness,
    }))

  dimensionGroups
    .selectAll('rect')
    .data(categoriesOf)
    .join('rect')
    .attr('x', (d) => d.x)
    .attr('y', (d) => d.dimensionY - d.thickness / 2)
    .attr('width', (d) => Math.max(0, d.dx))
    .attr('height', (d) => d.thickness)
    .attr('fill', '#4d4d4d')
    .append('title')
    .text((d) => `${d.name}: ${d.count}`)

  // set (dimension) names, to the left of each row
  if (showDimensionLabels) {
    dimensionsLayer
      .append('g')
      .attr('id', 'setLabels')
      .selectAll('text')
      .data(psDimensions)
      .join('text')
      .attr('x', -8)
      .attr('y', (d) => d.y)
      .attr('text-anchor', 'end')
      .attr('alignment-baseline', 'middle')
      .text((d) => d.name)
      .styles(styles.axisLabel)
  }

  // category names (and, optionally, values) above each bar
  if (showCategoryLabels) {
    const categoryLabels = dimensionGroups
      .append('g')
      .selectAll('text')
      .data(categoriesOf)
      .join('text')
      .attr('x', (d) => d.x + d.dx / 2)
      .attr('y', (d) => d.dimensionY - d.thickness / 2 - 4)
      .attr('text-anchor', 'middle')

    categoryLabels
      .append('tspan')
      .text((d) => d.name)
      .styles(styles.labelPrimary)

    if (showValues) {
      categoryLabels
        .append('tspan')
        .attr('x', (d) => d.x + d.dx / 2)
        .attr('dy', parseFloat(styles.labelSecondary.fontSize) + 2)
        .text((d) => d.count)
        .styles(styles.labelSecondary)
    }

    // hide overlapping labels, keeping the ones for bigger categories
    labelsOcclusion(categoryLabels, (d) => d.count)
  }

  // legend for the color scale ("color by" set), in its own reserved strip
  // to the right of the chart so it never overlaps it (see "showLegend"/
  // "legendWidth" in visualOptions.js)
  if (showLegend && setColumns.length) {
    const legendLayer = svg
      .append('g')
      .attr('id', 'legend')
      .attr('transform', `translate(${width},${margin.top})`)

    const chartLegend = legend().legendWidth(legendWidth)
    chartLegend.addColor(setColumns[colorIndex], colorScale)
    legendLayer.call(chartLegend)
  }
}
