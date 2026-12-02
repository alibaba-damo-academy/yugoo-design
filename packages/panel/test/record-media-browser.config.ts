import {defineConfig} from 'tsdown'
import {canvasBrowserAssets} from '../../../scripts/canvas-browser-assets.ts'
import {canvasBrowserDependencies} from '../../../scripts/canvas-browser-dependencies.ts'
import {dshClientStyles} from '../../../scripts/tsdown-client-styles.ts'
import {graphLayoutWorker} from '../../../scripts/graph-layout-worker.ts'
import {graphBrowserDependencies} from '../../../scripts/graph-browser-dependencies.ts'
const assets=canvasBrowserAssets(import.meta.url)
export default defineConfig({entry:{fixture:new URL('./record-media-browser.tsx',import.meta.url).pathname},outDir:process.env.MEDIA_F04_OUT,format:'esm',platform:'browser',tsconfig:false,dts:false,clean:false,deps:{alwaysBundle:[/.*/],onlyBundle:false},define:{'process.env.NODE_ENV':'"production"'},inputOptions:{resolve:{conditionNames:['import','browser','default']}},plugins:[{name:'source-dsl',resolveId(id){return id==='dsh-design-core/dsl'?new URL('../../core/src/panel-dsl.ts',import.meta.url).pathname:null}},canvasBrowserDependencies(import.meta.url),assets.plugin,dshClientStyles('record-media-source-fixture',import.meta.url,{preprocessCss:assets.preprocessCss}),graphLayoutWorker(),graphBrowserDependencies()]})
