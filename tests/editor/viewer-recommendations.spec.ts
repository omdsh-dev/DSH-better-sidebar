/**
 * Unsupported-file → recommended viewer plugin matching. The catalog's
 * `exts` metadata is the single source of truth; matching handles compound
 * suffixes, uppercase names, Windows paths and shared suffixes (more than one
 * entry may claim a format).
 */
import { describe, expect, it } from 'vitest'
import { viewerRecommendationsFor } from '../../src/client/editor/viewer-recommendations.ts'
import { builtinViewerPlugins } from '../../src/client/shell/plugins-viewers.ts'

const idsOf = (path: string): string[] => viewerRecommendationsFor(path).map(entry => entry.id)

const MODEL_EXTS = [
  'glb',
  'gltf',
  'obj',
  'stl',
  'ply',
  'fbx',
  'dae',
  '3mf',
  'vox',
  'pcd',
  'xyz',
  '3ds',
]

const VIDEO_EXTS = [
  'mp4',
  'm4v',
  'webm',
  'mov',
  'qt',
  'mkv',
  'avi',
  'wmv',
  'flv',
  'ogv',
  'ogg',
  'mpeg',
  'mpg',
  '3gp',
  '3g2',
  'm2ts',
]

const AUDIO_EXTS = [
  'mp3',
  'wav',
  'wave',
  'ogg',
  'oga',
  'opus',
  'flac',
  'm4a',
  'aac',
  'wma',
  'aif',
  'aiff',
  'amr',
  'ape',
  'caf',
  'mka',
]

describe('viewerRecommendationsFor', () => {
  it('recommends the 3D viewer for every advertised model suffix', () => {
    for (const ext of MODEL_EXTS) {
      expect(idsOf(`/workspace/robot.${ext}`), ext).toEqual(
        ext === 'xyz'
          ? ['dsh-bioviewer', '@local/dsh-3d-viewer']
          : ['@local/dsh-3d-viewer'],
      )
    }
  })

  it('recommends BioViewer for structures, maps, crystallography and gz compounds', () => {
    for (const path of [
      '/ws/1abc.pdb',
      '/ws/1abc.pdb.gz',
      '/ws/1abc.cif',
      '/ws/1abc.cif.gz',
      '/ws/map.mrc',
      '/ws/map.mrc.gz',
      '/ws/reflections.mtz.gz',
      '/ws/ligand.sdf',
      '/ws/model.cmm',
      '/ws/traj.xtc',
      'C:\\lab\\1abc.pdb.gz',
    ]) {
      expect(idsOf(path), path).toContain('dsh-bioviewer')
    }
  })

  it('recommends the video and audio plugins for their formats', () => {
    for (const ext of VIDEO_EXTS) {
      expect(idsOf(`/ws/clip.${ext}`), ext).toContain('dsh-video-preview')
    }
    for (const ext of AUDIO_EXTS) {
      expect(idsOf(`/ws/song.${ext}`), ext).toContain('@huanlin/dsh-plugin-better-sidebar-plugin-audio')
    }
  })

  it('recommends the Office plugin for the three Office formats', () => {
    for (const ext of ['docx', 'xlsx', 'pptx']) {
      expect(idsOf(`/ws/report.${ext}`), ext).toEqual(['@huanlin/dsh-plugin-better-sidebar-plugin-office'])
    }
  })

  it('handles uppercase names, Windows separators and compound suffixes', () => {
    expect(idsOf('C:\\Models\\ROBOT.GLB')).toEqual(['@local/dsh-3d-viewer'])
    expect(idsOf('/ws/1ABC.PDB.GZ')).toEqual(['dsh-bioviewer'])
    expect(idsOf('/ws/folder/points.xyz')).toEqual(['dsh-bioviewer', '@local/dsh-3d-viewer'])
  })

  it('does not recommend a plugin for unknown types, dotfiles or non-viewer catalog entries', () => {
    for (const path of [
      '/ws/archive.bin',
      '/ws/notes.md',
      '/ws/index.ts',
      '/ws/.glb',
      '/ws/README',
      '/ws/folder.glb/notes.txt',
      'plain',
    ]) {
      expect(idsOf(path), path).toEqual([])
    }
  })

  it('accepts a catalog injection and preserves catalog order', () => {
    const catalog = [
      {
        id: 'second',
        name: 'Second',
        url: 'https://github.com/a/b',
        description: 'b',
        install: 'cd ~/.dsh && dsh plugin --profile web add second',
        installSpec: 'second',
        exts: ['foo'],
      },
      {
        id: 'first',
        name: 'First',
        url: 'https://github.com/a/c',
        description: 'c',
        install: 'cd ~/.dsh && dsh plugin --profile web add first',
        installSpec: 'first',
        exts: ['foo', 'bar.baz'],
      },
    ]
    expect(viewerRecommendationsFor('/ws/a.foo', catalog).map(entry => entry.id)).toEqual(['second', 'first'])
    expect(viewerRecommendationsFor('/ws/a.bar.baz', catalog).map(entry => entry.id)).toEqual(['first'])
  })

  it('defaults to the shipped viewer catalog', () => {
    expect(idsOf('/ws/model.glb')).toEqual(['@local/dsh-3d-viewer'])
    expect(builtinViewerPlugins.length).toBeGreaterThan(0)
  })
})
