import type { TimelineAnnotation, TimelineReport, TimelineTask, TimelineTree, TimelineView } from '../../src/client/timeline/model.ts'
/**
 * Timeline model, weighted progress (`measureAll`), priority inheritance,
 * control request overlap/pending logic, report cadence helpers, unified graph
 * model, and narrow-panel layout tests.
 */
import { describe, expect, it } from 'vitest'
import { buildChronicleModel } from '../../src/client/timeline/chronicle-model.ts'
import { buildTimelineGraphModel, foldNodeId, planNodeId, timelineEdges } from '../../src/client/timeline/graph-model.ts'
import {
  annotationStatusMeta,
  buildReportHierarchy,
  buildStageSegments,
  computeActiveWorkMs,
  CONTROL_WAIT_MS,
  controlTargetsOverlap,
  correlateReportsForTask,
  correlateTasksForReport,
  estimateTaskRemainingMap,
  estimateTreeTiming,
  formatDateTimeRange,
  formatDuration,
  formatMinutes,
  formatPeriod,
  formatProgress,
  formatRelativeTime,
  formatWeight,
  latestControl,
  measureAll,
  parseTimelineView,
  pendingControl,
  prioritiesOf,
  reportEffectiveWindow,
  reportPeriods,
  savedPeriod,

  unwrapDegenerateRollup,
  validateCheckpointPreview,
} from '../../src/client/timeline/model.ts'
import { parseTimelineFoldLevel } from '../../src/shared/prefs-shared.ts'

function task(overrides: Partial<TimelineTask> & { id: string, title: string }): TimelineTask {
  return {
    parent: null,
    description: '',
    status: 'pending',
    done: [0, 1],
    timeShare: 1,
    remaining: null,
    mode: 'serial',
    note: '',
    details: '',
    priority: null,
    createdAt: 1000,
    updatedAt: 1000,
    history: [],
    ...overrides,
  }
}

describe('measureAll & progress semantics', () => {
  it('weights sibling tasks by timeShare and caps incomplete plans at 0.9999', () => {
    const tasks: TimelineTask[] = [
      task({
        id: 'a',
        title: 'Task A',
        status: 'done',
        done: [1, 1],
        timeShare: 3,
        remaining: 0,
      }),
      task({
        id: 'b',
        title: 'Task B',
        status: 'active',
        done: [1, 2],
        timeShare: 1,
        remaining: 60_000,
      }),
    ]
    const measures = measureAll(tasks, true)
    const root = measures.get(null)!
    // (3*1 + 1*0.5) / 4 = 0.875
    expect(root.progress).toBeCloseTo(0.875)
    expect(root.status).toBe('active')
    expect(root.remaining).toBe(60_000)
    expect(root.parts?.done.leaves).toBe(1)
    expect(root.parts?.active.leaves).toBe(1)
    expect(root.parts?.done.titles).toEqual(['Task A'])
    expect(root.parts?.active.titles).toEqual(['Task B'])
  })

  it('caps incomplete fraction at 0.9999 and formats below 100%', () => {
    const tasks: TimelineTask[] = [
      task({
        id: 'a',
        title: 'Big',
        status: 'done',
        done: [1, 1],
        timeShare: 100000,
      }),
      task({
        id: 'b',
        title: 'Tiny',
        status: 'active',
        done: [999, 1000],
        timeShare: 1,
      }),
    ]
    const root = measureAll(tasks).get(null)!
    expect(root.progress).toBeLessThanOrEqual(0.9999)
    expect(formatProgress(0.99999, 2)).toBe('99.99')
    expect(formatProgress(1, 2)).toBe('100.00')
    expect(formatWeight(1.500)).toBe('1.5')
  })

  it('computes serial sum vs parallel max remaining and excludes retired tasks', () => {
    const tasks: TimelineTask[] = [
      task({ id: 'g-serial', title: 'Serial', mode: 'serial' }),
      task({
        id: 's1',
        title: 'S1',
        parent: 'g-serial',
        status: 'active',
        remaining: 10_000,
      }),
      task({
        id: 's2',
        title: 'S2',
        parent: 'g-serial',
        status: 'pending',
        remaining: 25_000,
      }),
      task({ id: 'g-par', title: 'Parallel', mode: 'parallel' }),
      task({
        id: 'p1',
        title: 'P1',
        parent: 'g-par',
        status: 'active',
        remaining: 10_000,
      }),
      task({
        id: 'p2',
        title: 'P2',
        parent: 'g-par',
        status: 'pending',
        remaining: 40_000,
      }),
      task({
        id: 'ret',
        title: 'Retired',
        parent: 'g-par',
        status: 'retired',
        remaining: 999_999,
      }),
    ]
    const measures = measureAll(tasks)
    expect(measures.get('g-serial')?.remaining).toBe(35_000)
    expect(measures.get('g-par')?.remaining).toBe(40_000)
    expect(measures.get('ret')).toBeUndefined()
    expect(measures.get(null)?.remaining).toBe(75_000)
  })
})

describe('priorities & controls', () => {
  it('inherits parent priority unless overridden on child', () => {
    const tasks: TimelineTask[] = [
      task({ id: 'root', title: 'Root', priority: 'P1' }),
      task({
        id: 'c1',
        title: 'Child 1',
        parent: 'root',
        priority: null,
      }),
      task({
        id: 'c2',
        title: 'Child 2',
        parent: 'root',
        priority: 'P0',
      }),
    ]
    const map = prioritiesOf(tasks)
    expect(map.get('root')).toBe('P1')
    expect(map.get('c1')).toBe('P1')
    expect(map.get('c2')).toBe('P0')
  })

  it('detects overlapping control targets and pending control wait window', () => {
    const tree: TimelineTree = {
      id: 'tree-1',
      title: 'Plan',
      description: '',
      createdAt: 0,
      tasks: [
        task({ id: 'g', title: 'Group' }),
        task({ id: 'c', title: 'Child', parent: 'g' }),
      ],
    }
    expect(controlTargetsOverlap({ kind: 'tree', tree: 'tree-1' }, { kind: 'task', tree: 'tree-1', task: 'c' }, [tree])).toBe(true)
    expect(controlTargetsOverlap({ kind: 'task', tree: 'tree-1', task: 'g' }, { kind: 'task', tree: 'tree-1', task: 'c' }, [tree])).toBe(true)

    const annotations: TimelineAnnotation[] = [
      {
        id: 'note-1',
        target: { kind: 'task', tree: 'tree-1', task: 'g' },
        text: 'Pause',
        createdAt: 100_000,
        reply: null,
        control: { action: 'pause', delivery: 'accepted', outcome: null },
      },
    ]
    expect(pendingControl(annotations, { kind: 'task', tree: 'tree-1', task: 'c' }, [tree], 100_000 + CONTROL_WAIT_MS - 1)?.id).toBe('note-1')
    expect(pendingControl(annotations, { kind: 'task', tree: 'tree-1', task: 'c' }, [tree], 100_000 + CONTROL_WAIT_MS + 1)).toBeUndefined()
    expect(latestControl(annotations, { kind: 'task', tree: 'tree-1', task: 'g' })?.id).toBe('note-1')
    expect(annotationStatusMeta(annotations[0]!).labelKey).toBe('timelineControlWaiting')
  })
})

describe('periods, parsing, and checkpoint validation', () => {
  it('parses host projection and formats cadence durations', () => {
    const parsed = parseTimelineView({
      trees: [
        {
          id: 't1',
          title: 'Plan 1',
          description: '',
          tasks: [],
          createdAt: 1000,
        },
      ],
      annotations: [],
      activeTreeId: 't1',
      reports: [
        {
          id: 'r1',
          level: 1,
          start: 0,
          end: 3_600_000,
          policy: '[900000,4,4]',
          children: [],
          source: 'model',
          toolCount: 5,
          covered: 5,
          contextSeq: 10,
          summary: {
            progress: ['Done step'],
            uncertainties: [],
            userActions: [],
          },
        },
      ],
      error: null,
    })
    expect(parsed).not.toBeNull()
    expect(savedPeriod(parsed!.reports[0]!)).toBe(3_600_000)
    expect(reportPeriods({
      intervalMs: 900_000,
      rollupFactors: [4, 4],
    })).toEqual([900_000, 3_600_000, 14_400_000])
    expect(formatPeriod(900_000)).toBe('15m')
    expect(formatDuration(125_000)).toBe('2m 5s')
    expect(formatDuration(195 * 3_600_000 + 7 * 60_000)).toBe('8d 3h')
    expect(formatMinutes(195 * 60 + 7)).toBe('8d 3h')
    expect(formatRelativeTime(10_000, 10_000 + 5 * 60_000, true)).toBe('5m前')
    // Cross-day range includes MM/DD dates so multi-day windows never look like same-day hours
    const crossDay = formatDateTimeRange(new Date(2026, 10, 25, 10, 39).getTime(), new Date(2026, 11, 2, 20, 40).getTime())
    expect(crossDay).toBe('11/25 10:39 – 12/02 20:40')
    const sameDay = formatDateTimeRange(new Date(2026, 11, 2, 10, 39).getTime(), new Date(2026, 11, 2, 11, 15).getTime())
    expect(sameDay).toBe('10:39 – 11:15')
  })

  it('estimates tree timing across running, idle, and done states plus task breakdown', () => {
    const tree: TimelineTree = {
      id: 't1',
      title: 'Plan',
      description: '',
      createdAt: 0,
      tasks: [
        task({
          id: 'a',
          title: 'A',
          status: 'done',
          done: [1, 1],
          timeShare: 1,
          updatedAt: 300_000,
        }),
        task({
          id: 'p',
          title: 'Parallel',
          mode: 'parallel',
          timeShare: 3,
          updatedAt: 600_000,
        }),
        task({
          id: 'p1',
          title: 'P1',
          parent: 'p',
          status: 'active',
          done: [1, 2],
          timeShare: 2,
          updatedAt: 600_000,
        }),
        task({
          id: 'p2',
          title: 'P2',
          parent: 'p',
          status: 'pending',
          done: [0, 1],
          timeShare: 2,
          updatedAt: 600_000,
        }),
      ],
    }
    const measures = measureAll(tree.tasks)
    const overall = measures.get(null)

    const idleTiming = estimateTreeTiming(tree, overall, false, 900_000)
    expect(idleTiming.working).toBe(false)
    expect(idleTiming.showEstimate).toBe(true)
    expect(idleTiming.elapsedMs).toBe(600_000)
    expect(idleTiming.remainingMs).not.toBeNull()
    expect(idleTiming.estimatedEndAt).toBeNull()

    const liveTiming = estimateTreeTiming(tree, overall, true, 900_000)
    expect(liveTiming.working).toBe(true)
    expect(liveTiming.estimatedEndAt).toBe(900_000 + liveTiming.remainingMs!)

    const taskMap = estimateTaskRemainingMap(tree, measures, idleTiming.remainingMs)
    // p gets 100% of plan remaining budget (only unfinished root task); p2 has twice the remaining effort of p1 under parallel mode.
    expect(taskMap.get('p')).toBeCloseTo(idleTiming.remainingMs!)
    expect(taskMap.get('p2')).toBeCloseTo(idleTiming.remainingMs!)
    expect(taskMap.get('p1')).toBeCloseTo(idleTiming.remainingMs! * 0.5)
    expect(taskMap.has('a')).toBe(false)

    const preview = validateCheckpointPreview(JSON.stringify({
      format: 'dsh-timeline-tree',
      version: 1,
      title: 'Imported',
      tasks: [
        {
          id: 'a',
          title: 'Step 1',
          status: 'done',
          done: [1, 1],
        },
      ],
    }))
    expect(preview).toEqual({ title: 'Imported', taskCount: 1, progress: 1 })
  })
})

describe('temporal correlation and hierarchical rollups', () => {
  it('correlates tasks <-> reports and builds non-duplicating report hierarchy', () => {
    const reports: TimelineReport[] = [
      {
        id: 'r0-old',
        level: 0,
        start: 1000,
        end: 2000,
        policy: '[1000,4]',
        children: [],
        source: 'model',
        toolCount: 4,
        covered: 4,
        contextSeq: 5,
        summary: {
          progress: ['Early step'],
          uncertainties: [],
          userActions: [],
        },
      },
      {
        id: 'r1-rollup',
        level: 1,
        start: 1000,
        end: 4000,
        policy: '[1000,4]',
        children: ['r0-old'],
        source: 'model',
        toolCount: 8,
        covered: 8,
        contextSeq: 10,
        summary: {
          progress: ['Hour rollup'],
          uncertainties: [],
          userActions: [],
        },
      },
      {
        id: 'r0-new',
        level: 0,
        start: 4000,
        end: 5000,
        policy: '[1000,4]',
        children: [],
        source: 'model',
        toolCount: 2,
        covered: 2,
        contextSeq: 12,
        summary: {
          progress: ['Latest step'],
          uncertainties: [],
          userActions: [],
        },
      },
    ]

    const t1 = task({
      id: 't1',
      title: 'First task',
      status: 'active',
      done: [1, 2],
      updatedAt: 4500,
      history: [
        {
          parent: null,
          title: 'First task',
          description: '',
          status: 'active',
          progress: 0.5,
          previousProgress: 0,
          done: [1, 2],
          weight: 1,
          note: 'Midway',
          details: '',
          priority: null,
          at: 1500,
        },
      ],
    })
    const tree: TimelineTree = {
      id: 'tree-1',
      title: 'Plan',
      description: '',
      createdAt: 1000,
      tasks: [t1],
    }

    const windowEvents = correlateTasksForReport([tree], reports[0]!)
    expect(windowEvents).toHaveLength(1)
    expect(windowEvents[0]?.fromProgress).toBe(0)
    expect(windowEvents[0]?.toProgress).toBe(0.5)

    const matchedReports = correlateReportsForTask(t1, reports)
    expect(matchedReports.map(r => r.id)).toEqual(['r0-new', 'r1-rollup', 'r0-old'])

    const hierarchy = buildReportHierarchy(reports)
    expect(hierarchy.map(b => b.report.id)).toEqual(['r0-new', 'r1-rollup'])
    expect(hierarchy[1]?.children.map(c => c.report.id)).toEqual(['r0-old'])
  })
})

describe('unified flow graph model & contiguous folding', () => {
  it('folds contiguous completed sibling leaves in-place and preserves execution order', () => {
    const tree: TimelineTree = {
      id: 'tree-1',
      title: 'Big Plan',
      description: '',
      createdAt: 0,
      tasks: [
        task({
          id: 'd1',
          title: 'Done 1',
          status: 'done',
          done: [1, 1],
        }),
        task({
          id: 'a1',
          title: 'Active 1',
          status: 'active',
          done: [1, 2],
        }),
        task({
          id: 'd2',
          title: 'Done 2',
          status: 'done',
          done: [1, 1],
        }),
      ],
    }
    const measures = measureAll(tree.tasks, true)
    const priorities = prioritiesOf(tree.tasks)
    const foldedNodes = buildTimelineGraphModel({
      tree,
      measures,
      priorities,
      annotations: [],
      foldLevel: 'stage',
      foldedIds: new Set(),
      expandedGroups: new Set(),
      collapsedIds: new Set(),
    })
    // In-place folding keeps a1 between the two done positions!
    const ids = foldedNodes.filter(n => n.kind !== 'plan').map(n => n.id)
    const foldId = foldNodeId(planNodeId('tree-1'))
    expect(ids).toEqual([foldId, 'a1', `${foldId}:1`])
    expect(timelineEdges(foldedNodes)).toHaveLength(3)

    const expandedNodes = buildTimelineGraphModel({
      tree,
      measures,
      priorities,
      annotations: [],
      foldLevel: 'stage',
      foldedIds: new Set(),
      expandedGroups: new Set([foldId]),
      collapsedIds: new Set(),
    })
    expect(expandedNodes.some(n => n.kind === 'fold')).toBe(false)
    expect(expandedNodes.filter(n => n.kind === 'task').map(n => n.id)).toEqual(['d1', 'a1', 'd2'])

    // Status filter keeps only matching leaves
    const activeOnly = buildTimelineGraphModel({
      tree,
      measures,
      priorities,
      annotations: [],
      foldLevel: 'stage',
      statusFilter: 'active',
      foldedIds: new Set(),
      expandedGroups: new Set(),
      collapsedIds: new Set(),
    })
    expect(activeOnly.filter(n => n.kind === 'task').map(n => n.id)).toEqual(['a1'])
  })

  it('unwraps a lone root group whose title duplicates the plan title', () => {
    const tree: TimelineTree = {
      id: 'tree-dup',
      title: 'Demo Plan',
      description: '',
      createdAt: 0,
      tasks: [
        task({ id: 'root-dup', title: 'Demo Plan' }),
        task({
          id: 's1',
          title: 'Phase 1',
          parent: 'root-dup',
          status: 'active',
        }),
        task({
          id: 's2',
          title: 'Phase 2',
          parent: 'root-dup',
          status: 'pending',
        }),
      ],
    }
    const nodes = buildTimelineGraphModel({
      tree,
      measures: measureAll(tree.tasks),
      priorities: prioritiesOf(tree.tasks),
      annotations: [],
      foldLevel: 'stage',
      foldedIds: new Set(),
      expandedGroups: new Set(),
      collapsedIds: new Set(),
    })
    expect(nodes.filter(n => n.kind === 'task').map(n => n.id)).toEqual(['s1', 's2'])
  })

  it('respects configurable foldLevel (stage default, leaf only, none)', () => {
    expect(parseTimelineFoldLevel(undefined)).toBe('stage')
    expect(parseTimelineFoldLevel('stage')).toBe('stage')
    expect(parseTimelineFoldLevel('leaf')).toBe('leaf')
    expect(parseTimelineFoldLevel('none')).toBe('none')

    const tree: TimelineTree = {
      id: 'tree-fold',
      title: 'Fold Levels Plan',
      description: '',
      createdAt: 0,
      tasks: [
        task({ id: 'stage-done', title: 'Completed Stage' }),
        task({
          id: 'sd-1',
          title: 'SD 1',
          parent: 'stage-done',
          status: 'done',
          done: [1, 1],
        }),
        task({
          id: 'sd-2',
          title: 'SD 2',
          parent: 'stage-done',
          status: 'done',
          done: [1, 1],
        }),
        task({ id: 'stage-active', title: 'Active Stage' }),
        task({
          id: 'sa-1',
          title: 'SA 1',
          parent: 'stage-active',
          status: 'done',
          done: [1, 1],
        }),
        task({
          id: 'sa-2',
          title: 'SA 2',
          parent: 'stage-active',
          status: 'done',
          done: [1, 1],
        }),
        task({
          id: 'sa-3',
          title: 'SA 3',
          parent: 'stage-active',
          status: 'active',
          done: [1, 2],
        }),
      ],
    }
    const base = {
      tree,
      measures: measureAll(tree.tasks),
      priorities: prioritiesOf(tree.tasks),
      annotations: [],
      foldedIds: new Set<string>(),
      expandedGroups: new Set<string>(),
      collapsedIds: new Set<string>(),
    }

    // 'stage' (default): completed main stage collapses its subtasks AND active stage folds done leaves
    const stageNodes = buildTimelineGraphModel({ ...base, foldLevel: 'stage' })
    const stageDoneNode = stageNodes.find(n => n.kind === 'task' && n.id === 'stage-done')
    expect(stageDoneNode?.kind === 'task' && stageDoneNode.collapsed).toBe(true)
    expect(stageNodes.some(n => n.kind === 'task' && n.id === 'sd-1')).toBe(false)
    expect(stageNodes.some(n => n.kind === 'fold' && n.parentId === 'stage-active')).toBe(true)

    // 'leaf': completed main stage stays expanded, while completed sibling leaves still fold
    const leafNodes = buildTimelineGraphModel({ ...base, foldLevel: 'leaf' })
    const leafDoneStage = leafNodes.find(n => n.kind === 'task' && n.id === 'stage-done')
    expect(leafDoneStage?.kind === 'task' && leafDoneStage.collapsed).toBe(false)
    expect(leafNodes.some(n => n.kind === 'fold' && n.parentId === 'stage-done')).toBe(true)
    expect(leafNodes.some(n => n.kind === 'fold' && n.parentId === 'stage-active')).toBe(true)

    // 'none': neither stages nor leaves auto-fold
    const noneNodes = buildTimelineGraphModel({ ...base, foldLevel: 'none' })
    expect(noneNodes.some(n => n.kind === 'fold')).toBe(false)
    expect(noneNodes.filter(n => n.kind === 'task').map(n => n.id)).toEqual([
      'stage-done',
      'sd-1',
      'sd-2',
      'stage-active',
      'sa-1',
      'sa-2',
      'sa-3',
    ])
  })

  it('uses active workMs over multi-day idle wall-clock, unwraps degenerate rollups, builds stage ribbon and unified chronicle', () => {
    const day0 = 1_700_000_000_000
    const day7 = day0 + 7 * 86_400_000
    const tree: TimelineTree = {
      id: 'tree-multi',
      title: 'Long Plan',
      description: '',
      createdAt: day0,
      tasks: [
        task({ id: 'g1', title: 'Done Stage', timeShare: 1 }),
        task({
          id: 'd1',
          title: 'D1',
          parent: 'g1',
          status: 'done',
          done: [1, 1],
          createdAt: day0,
          updatedAt: day0 + 30_000,
        }),
        task({ id: 'g2', title: 'Active Stage', timeShare: 3 }),
        task({
          id: 'a1',
          title: 'A1',
          parent: 'g2',
          status: 'active',
          done: [1, 2],
          createdAt: day0,
          updatedAt: day7 + 58_000,
          history: [
            {
              parent: 'g2',
              title: 'A1',
              description: '',
              status: 'active',
              progress: 0.5,
              previousProgress: 0,
              done: [1, 2],
              weight: 3,
              note: 'Progressed on day 7',
              details: '',
              priority: null,
              at: day7 + 58_000,
            },
          ],
        }),
      ],
    }

    const r15: TimelineReport = {
      id: 'r15',
      level: 0,
      start: day0,
      end: day7 + 60_000,
      policy: '[900000,4,4]',
      children: [],
      source: 'model',
      toolCount: 8,
      covered: 8,
      contextSeq: 12,
      workMs: 58_000,
      ranges: [
        [day7 + 2_000, day7 + 60_000],
      ],
      summary: {
        progress: ['Same summary'],
        uncertainties: [],
        userActions: ['Check output'],
      },
    }
    const r1h: TimelineReport = {
      ...r15,
      id: 'r1h',
      level: 1,
      children: ['r15'],
    }
    const r4h: TimelineReport = {
      ...r15,
      id: 'r4h',
      level: 2,
      children: ['r1h'],
    }

    // Effective window uses real burst ranges, not 7-day watermark
    expect(reportEffectiveWindow(r4h)).toEqual({ start: day7 + 2_000, end: day7 + 60_000, isBurst: true })

    // Active work excludes 7-day idle sleep
    const measures = measureAll(tree.tasks, true)
    const activeMs = computeActiveWorkMs(tree, [r15, r1h, r4h], false, day7 + 60_000)
    expect(activeMs).toBe(58_000)
    const timing = estimateTreeTiming(tree, measures.get(null), false, day7 + 60_000, [r15, r1h, r4h])
    expect(timing.estimateBasis).toBe('active')
    expect(timing.remainingMs!).toBeLessThan(120_000)

    // Degenerate 1-child triple rollup collapses into 1 primary entry with 2 merged levels
    const branches = buildReportHierarchy([r15, r1h, r4h])
    expect(branches).toHaveLength(1)
    const unwrapped = unwrapDegenerateRollup(branches[0]!)
    expect(unwrapped.primary.id).toBe('r4h')
    expect(unwrapped.collapsedLevels).toEqual([1, 0])
    expect(unwrapped.subBranches).toHaveLength(0)

    // Stage segments reflect 1:3 timeShare proportion
    const stages = buildStageSegments(tree, measures)
    expect(stages.map(s => s.id)).toEqual(['g1', 'g2'])
    expect(stages[0]?.weightShare).toBeCloseTo(0.25)
    expect(stages[1]?.weightShare).toBeCloseTo(0.75)

    // Unified chronicle merges report + earlier day0 milestone + hiatus divider + scrubber
    const view: TimelineView = {
      trees: [tree],
      reports: [r15, r1h, r4h],
      annotations: [],
      activeTreeId: tree.id,
      error: null,
    }
    const chronicle = buildChronicleModel({
      view,
      filter: 'all',
      reportLevelFilter: 'all',
      showNoActivity: false,
    })
    expect(chronicle.entries.some(e => e.kind === 'report' && e.report.id === 'r4h')).toBe(true)
    expect(chronicle.entries.some(e => e.kind === 'milestone')).toBe(true)
    expect(chronicle.entries[0]?.gapAfterMs).toBeGreaterThan(6 * 86_400_000)
    expect(chronicle.scrubber.some(s => s.hasGapBefore)).toBe(true)
  })
})
