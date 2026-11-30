(async()=>{
  const B=BS,tests=[],errors=window.testErrors||[],saved=[];let onSave=null;
  // Preserve callback exceptions with a JS stack when WebKit reports an anonymous global error.
  const reportAsync=(kind,callback)=>function(...args){
    try{return callback.apply(this,args);}
    catch(error){
      webkit.messageHandlers.qaResult.postMessage({fatal:String(error),callback:kind,stack:error?.stack||''});
      throw error;
    }
  };
  const nativeFrame=window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame=callback=>nativeFrame(reportAsync('animation frame',callback));
  for(const name of ['ResizeObserver','MutationObserver']){
    const Observer=window[name];
    window[name]=class extends Observer{
      constructor(callback){super(reportAsync(name,callback));}
    };
  }
  const assert=(value,message)=>{if(!value)throw Error(message);};
  const one=selector=>{const elements=document.querySelectorAll(selector);assert(elements.length===1,selector+' matched '+elements.length+' elements');return elements[0];};
  const click=action=>{if(!document.querySelector('[data-action="'+action+'"]')&&['wizard','export-scope','workspace'].includes(action))one('[data-action="project-menu"]').click();if(!document.querySelector('[data-action="'+action+'"]')&&action==='recover-groups')one('[data-action="glass-menu"][data-id="project"]').click();one('[data-action="'+action+'"]').click();};
  const change=(scope,field,value)=>{const element=one('[data-scope="'+scope+'"][data-field="'+field+'"]');if(element.type==='checkbox')element.checked=!!value;else element.value=String(value);element.dispatchEvent(new Event('change',{bubbles:true}));};
  const check=async(name,job)=>{
    webkit.messageHandlers.qaResult.postMessage({progress:'START '+name});
    // Independent user actions happen on separate event-loop turns in a painted window.
    await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
    try{
      await job();tests.push({name,pass:true});
      webkit.messageHandlers.qaResult.postMessage({progress:'PASS '+name});
    }catch(error){tests.push({name,pass:false,error:error.message,stack:error.stack});}
  };
  B.saveFile=async(name,data,mime)=>{const bytes=typeof data==='string'?B.utf8(data):data;const item={name,bytes:Array.from(bytes),mime};saved.push(item);webkit.messageHandlers.qaResult.postMessage({progress:'SAVED '+name+' '+Date.now()});onSave?.(item);return{status:'saved'};};
  const exportFile=async(format)=>{webkit.messageHandlers.qaResult.postMessage({progress:'EXPORT '+format+' '+Date.now()});click('export');change('modal','format',format);const pending=new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('Export did not complete')),10000);onSave=item=>{clearTimeout(timeout);onSave=null;resolve(item);};});click('do-export');const result=await pending;await Promise.resolve();await Promise.resolve();return result;};
  webkit.messageHandlers.qaResult.postMessage({progress:'APP SCRIPT LOADED'});await B.ready;
  await check('Published app starts empty without seeded groups or a production demo generator',()=>{assert(B.state.p.sources.length===0&&B.getGroup().samples.length===0&&B.getGroup().objects.length===0,'Production startup is not empty');assert(typeof B.demoProject==='undefined','Production demo generator leaked into runtime');});
  await check('Import before designing groups retains originals without fabricating lanes or ROIs',async()=>{const fixture=B.syntheticProject(),preview=fixture.sources[0].url,bytes=B.unbase64(preview.split(',')[1]);await B.importFiles([new File([bytes],'USER-selected.png',{type:'image/png'})]);assert(B.state.p.sources.length===1,'Source was not imported');assert(B.getGroup().samples.length===0,'Samples were fabricated');assert(B.getGroup().objects[0].rois.length===0,'ROIs were fabricated');B.validate(B.state.p);});
  await check('BMP imports use actual palette and BGR colors and preserve original file bytes',async()=>{
    const samples=[
      {file:'SYNTHETIC-indexed.bmp',encoded:'Qk1CAAAAAAAAAD4AAAAoAAAAAgAAAAEAAAABAAgAAAAAAAQAAAAAAAAAAAAAAAIAAAAAAAAAERERANPT0wAAAQAA',gray:'17,211',rgb:'17,17,17,211,211,211'},
      {file:'SYNTHETIC-color.bmp',encoded:'Qk0+AAAAAAAAADYAAAAoAAAAAgAAAAEAAAABABgAAAAAAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAD/AP8AAAA=',gray:'76,150',rgb:'255,0,0,0,255,0'}
    ];
    assert(one('#images-input').accept.includes('.bmp'),'BMP hidden from picker');
    for(const sample of samples){
      await B.importFiles([new File([B.unbase64(sample.encoded)],sample.file,{type:'image/bmp'})]);
      const source=B.state.p.sources.find(v=>v.name===sample.file);
      assert(source&&source.width===2&&source.height===1,'BMP import failed');
      assert(String(B.unbase64(source.pixels))===sample.gray&&String(B.unbase64(source.rgbPixels))===sample.rgb,'BMP pixels changed');
      assert(B.base64(B.sourceDownload(source).bytes)===sample.encoded,'Original BMP changed');
    }
    B.validate(JSON.parse(JSON.stringify(B.state.p)));
  });
  const defaults=JSON.parse(JSON.stringify(B.state.ui));
  const reset=()=>{B.state.p=B.syntheticProject();B.state.ui={...JSON.parse(JSON.stringify(defaults)),tab:'design',group:B.state.p.activeGroup,selected:[],analysisId:'',modal:null};B.state.past=[];B.state.future=[];B.render();};
  reset();
  await check('Page renders real controls and editable simulated images',()=>{assert(document.title.includes('BlotStudio'),'Wrong page');assert(document.querySelectorAll('[data-action="tab"]').length===4,'Workflow navigation missing');assert(B.getGroup().objects.filter(o=>o.type==='image').length===3,'Images missing');for(const button of document.querySelectorAll('.app-header button')){const r=button.getBoundingClientRect();assert(r.left>=0&&r.right<=innerWidth+1,'Header control is clipped: '+button.textContent);}});
  await check('Saved lane designs reopen and load without overwriting measurements; shrinking requires confirmation',async()=>{
    reset();click('wizard');change('modal','groups','Vehicle,Drug');change('modal','newPresetName','Two groups');
    click('save-design-preset');assert(B.state.p.designPresets.length===1,'Preset was not saved');
    const encoded=JSON.stringify(B.state.p);
    await B.openProject(new File([encoded],'lanes.wbproj',{type:'application/json'}));
    click('wizard');change('modal','presetName','Two groups');click('load-design-preset');
    assert(one('[data-field="groups"]').value==='Vehicle,Drug','Preset did not restore the grouping');
    assert(one('[role="dialog"] pre').textContent.includes('Drug'),'Loaded design has no preview');
    assert(B.getGroup().samples.length===12,'Loading altered the active experiment');
    const originalCount=B.getGroup().objects.filter(v=>v.type==='image').reduce((n,v)=>n+v.rois.length,0);
    click('apply-design');
    assert(one('[role="alert"]').textContent.includes(String(originalCount-6)),'Loss count missing');
    assert(B.getGroup().samples.length===12,'Confirmation did not protect measurements');
    change('modal','groups','A,B');assert(!document.querySelector('[role="dialog"] pre'),'Stale preview');
    click('apply-design');assert(!!B.state.ui.modal,'Change bypassed confirmation');click('apply-design');
    assert(B.getGroup().samples.length===2&&B.getGroup().samples[1].group==='B','Confirmed design was not applied');
    click('wizard');change('modal','presetName','Two groups');click('delete-design-preset');
    assert(B.state.p.designPresets.length===0&&B.getGroup().samples.length===2,'Deleting changed measurements');reset();
  });
  await check('ROI review follows actual lane assignment and shows missing lanes after deletion',()=>{
    reset();B.state.ui.tab='analysis';const image=B.getAnalysis();
    const first=image.rois[0],fourth=image.rois[3];image.rois=[fourth,first];B.state.ui.roiId='';B.render();
    assert(one('[data-roi="'+fourth.id+'"] text').textContent==='4','Original overlay mislabeled lane four');
    const rows=Array.from(document.querySelectorAll('tr[data-action="roi-select"]'));
    assert(rows.map(row=>row.cells[0].textContent).join(',')==='1,4','Results did not follow actual lane order');
    assert(one('.lane-review').textContent.includes('缺少 ROI：2、3、5'),'Missing lane indicator');
    one('.lane-review [aria-label="下一条"]').click();assert(B.state.ui.roiId===first.id,'First selection incorrect');
    one('.lane-review [aria-label="下一条"]').click();assert(B.state.ui.roiId===fourth.id,'Wrong next selection');
    assert(one('.lane-review [aria-label="下一条"]').disabled,'Past last lane');
    one('.lane-review [aria-label="上一条"]').click();assert(B.state.ui.roiId===first.id,'Wrong previous selection');reset();
  });
  await check('Matrix wizard previews and applies twelve distinct sample lanes',()=>{click('wizard');change('modal','mode','matrix');change('modal','repeats',3);change('modal','factors','基因型:WT,cKO\n处理:Vehicle,Drug');click('preview-design');assert(document.querySelector('[role="dialog"]').textContent.includes('cKO / Drug'),'Preview missing');click('apply-design');assert(B.getGroup().samples.length===12,'Lane count');assert(B.getGroup().samples[9].factors.处理==='Drug','Factor identity');assert(B.state.ui.modal===null,'Dialog did not close');});
  await check('Condition form calculates planned volume while keeping actual use blank',()=>{click('open-conditions-editor');change('condition','name','SYNTHETIC loading QA');one('[data-action="condition-section"][data-id="lanes"]').click();change('condition','gels.0.lanes.0.concentration',2);change('condition','gels.0.lanes.0.target',20);assert(B.state.ui.conditionDraft.gels[0].lanes[0].planned==='10','Calculation mismatch');assert(B.state.ui.conditionDraft.gels[0].lanes[0].actual==='','Actual amount invented');click('save-conditions');assert(B.state.p.conditionRecords[0].name==='SYNTHETIC loading QA','Condition not saved');});
  await check('Analysis controls change ellipse method and retain immutable source pixels',()=>{reset();B.state.ui.tab='analysis';B.render();const source=B.state.p.sources[0],encoded=source.pixels;click('methods');change('modal','background','none');change('modal','convert8',false);change('modal','method','ellipse');click('apply-methods');assert(B.getAnalysis().analysis.method==='ellipse','Method not applied');assert(document.querySelector('#analysis-image ellipse'),'Ellipse not rendered');assert(source.pixels===encoded,'Original pixels changed');assert(B.records(B.state.p,B.getGroup())[0].area>0,'No measurement');});
  await check('Cloned graphs remap both denominators; duplicate IDs cannot inflate n',()=>{B.commit('Configure synthetic denominators',(_project,group)=>{const images=group.objects.filter(v=>v.type==='image');images[0].controlId=images[1].id;images[0].totalId=images[2].id;});const original=B.getGroup();B.state.ui.modal={type:'group-menu',id:original.id};B.render();click('clonegroup');const copy=B.getGroup(),clones=copy.objects.filter(v=>v.type==='image');assert(clones[0].controlId===clones[1].id,'Control reference points to old group');assert(clones[0].totalId===clones[2].id,'Total reference points to old group');B.state.ui.checkedGroups=[original.id,copy.id];B.state.ui.tab='stats';B.state.ui.statsProtein='p-Akt';B.state.ui.metric='corrected';B.render();assert(B.currentStats().error.includes('重复样本'),'Duplicate sample pooling not rejected');});
  await check('Deleted graphs appear in recovery and restore with their source relationships',()=>{B.state.ui.tab='edit';const id=B.getGroup().id;B.state.ui.modal={type:'group-menu',id};B.render();click('deletegroup');assert(B.state.p.deletedGroups.some(v=>v.group.id===id),'Not archived');click('recover-groups');one('[data-action="restore-group"][data-id="'+id+'"]').click();assert(B.state.p.groups.some(v=>v.id===id),'Not restored');B.validate(B.state.p);});
  await check('Statistical name editing preserves original sample annotations',()=>{B.state.ui.tab='stats';B.state.ui.checkedGroups=[];B.render();const original=B.getGroup().samples[0].group;click('statistics-settings');change('modal','groups',original+'=Control renamed');click('apply-statistics-settings');assert(B.currentStats().records[0].group==='Control renamed','Alias not applied');assert(B.getGroup().samples[0].group===original,'Raw sample group changed');click('clear-statistics-settings');assert(!B.state.p.statisticsSettings,'Mapping not cleared');});
  await check('Statistical chart styles, editable captions and native SVG persist across a project round trip',async()=>{
    reset();
    Object.assign(B.state.ui,{tab:'stats',statsProtein:'p-Akt',metric:'corrected',normalize:false});
    B.render();
    const count=B.currentStats().rows.length;
    assert(count>0,'Fixture has no measurements');
    click('chart-options');
    change('modal','mode','points');change('modal','error','sem');
    change('modal','title','Synthetic <summary>');change('modal','axisLabel','Custom & units');
    click('apply-chart-options');
    const rendered=one('.chart-panel svg');
    assert(rendered.textContent.includes('Synthetic <summary>')&&rendered.textContent.includes('Custom & units'),'Custom captions missing');
    assert(rendered.textContent.includes('Error bars = SEM'),'Uncertainty caption does not reflect SEM');
    assert(rendered.querySelectorAll('circle').length===count,'A displayed sample is missing');
    assert(rendered.querySelectorAll('rect').length===1,'Bars remain in points-only mode');
    const exported=new Promise(resolve=>onSave=item=>{onSave=null;resolve(item);});
    click('chart-export');
    const file=await exported;
    assert(new TextDecoder().decode(Uint8Array.from(file.bytes))===B.statsChartSVG(),'Exported chart differs from preview');
    const projectFile=new File([JSON.stringify(B.state.p)],'SYNTHETIC-chart.wbproj',{type:'application/json'});
    await B.openProject(projectFile);
    assert(one('.chart-panel svg').textContent.includes('Custom & units'),'Opening the saved project lost its chart style');
    change('ui','metric','raw');
    assert(!one('.chart-panel svg').textContent.includes('Custom & units'),'Axis from another metric leaked into this chart');
    reset();
  });

  await check('Real JPG, linked SVG, XLSX, PPTX and project exports complete',async()=>{reset();B.state.ui.tab='edit';B.render();for(const format of ['jpg','svg-linked','xlsx','pptx','project']){const file=await exportFile(format);assert(file.bytes.length>100,'Empty '+format);if(format==='jpg')assert(file.bytes[0]===255&&file.bytes[1]===216,'Invalid JPEG');else if(format!=='project')assert(file.bytes[0]===80&&file.bytes[1]===75,'Invalid ZIP package '+format);else{const project=B.validate(JSON.parse(new TextDecoder().decode(Uint8Array.from(file.bytes))));assert(project.sources.length===3,'Sources lost');}}});
  await check('Topic-scoped Excel supports more than thirty graphs',async()=>{reset();for(let i=0;i<31;i++)B.state.p.groups.push(B.blankGroup('SYNTHETIC scope '+i));B.render();click('export-scope');change('modal','scope','topic');const pending=new Promise(resolve=>onSave=item=>{onSave=null;resolve(item);});click('export-scoped');const file=await pending;assert(file.bytes[0]===80&&file.bytes[1]===75,'Invalid workbook');await Promise.resolve();await Promise.resolve();});
  await check('Modular insert and arrange menus dispatch existing editing actions',()=>{
    reset();B.state.ui.tab='edit';B.render();const toolbar=one('.glass-toolbar'),editor=one('.editor-center'),bar=toolbar.getBoundingClientRect(),area=editor.getBoundingClientRect();
    assert(editor.contains(toolbar),'Floating toolbar is not inside the editor');assert(bar.left>=area.left-1&&bar.right<=area.right+1&&bar.top>=area.top-1&&bar.bottom<=area.bottom+1,'Floating toolbar exceeds the visible editor');
    const visibleClick=selector=>{const button=one(selector),rect=button.getBoundingClientRect(),hit=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);assert(rect.left>=0&&rect.top>=0&&rect.right<=innerWidth+1&&rect.bottom<=innerHeight+1,'Editing control exceeds the viewport: '+selector);assert(rect.width>0&&rect.height>0&&hit&&button.contains(hit),'Editing control is hidden or covered: '+selector);button.click();};
    const before=B.getGroup().objects.length;visibleClick('[data-action="glass-menu"][data-id="insert"]');visibleClick('[data-action="add"][data-id="text"]');assert(B.getGroup().objects.length===before+1,'Insert menu did not add text');assert(!document.querySelector('.glass-popover'),'Insert popover stayed open');visibleClick('[data-action="glass-menu"][data-id="arrange"]');visibleClick('[data-action="duplicate"]');assert(B.getGroup().objects.length===before+2,'Arrange menu did not duplicate');assert(!document.querySelector('.glass-popover'),'Arrange popover stayed open');
  });
  await check('Project create menu and pane toggles remain reachable',()=>{reset();B.state.ui.tab='edit';B.render();click('toggle-sidebar');assert(document.querySelector('.sidebar').hidden,'Project pane did not collapse');click('toggle-sidebar');assert(!document.querySelector('.sidebar').hidden,'Project pane did not reopen');click('toggle-inspector');assert(document.querySelector('.inspector').hidden,'Inspector did not collapse');click('toggle-inspector');one('[data-action="glass-menu"][data-id="create"]').click();click('newgroup');change('modal','name','SYNTHETIC modular project');click('create-group');assert(B.getGroup().name==='SYNTHETIC modular project','Create menu failed');B.validate(B.state.p);});
  await check('Reference disclosure survives editing without changing analytical pixels',async()=>{reset();B.state.ui.tab='analysis';B.render();const pixels=B.state.p.sources[0].pixels,details=one('[data-glass-fold="references"]');if(!details.open){const toggled=new Promise(resolve=>details.addEventListener('toggle',resolve,{once:true}));details.open=true;await toggled;}change('analysis','protein','SYNTHETIC p-Akt');assert(one('[data-glass-fold="references"]').open,'Disclosure collapsed during editing');assert(B.state.p.sources[0].pixels===pixels,'Analytical pixels changed');reset();});
  await check('Save/open round trip preserves conditions, analysis and group labels',async()=>{B.state.p.conditionRecords=[B.newConditionRecord(B.getGroup())];B.state.p.conditionRecords[0].name='SYNTHETIC retained conditions';const project=JSON.stringify(B.state.p);await B.openProject(new File([project],'SYNTHETIC.wbproj',{type:'application/json'}));assert(B.state.p.conditionRecords[0].name==='SYNTHETIC retained conditions','Condition lost');assert(B.state.p.sources.length===3,'Original sources lost');});
  await check('Real keyboard copy/paste transfers original pixels across projects and supports undo/redo',async()=>{
    reset();B.state.ui.tab='edit';const original=B.getGroup().objects.find(v=>v.type==='image'),source=B.state.p.sources.find(v=>v.id===original.sourceId),pixels=source.pixels;B.state.ui.selected=[original.id];B.render();
    const key=(value,shift=false)=>document.body.dispatchEvent(new KeyboardEvent('keydown',{key:value,ctrlKey:true,shiftKey:shift,bubbles:true,cancelable:true}));
    key('c');const empty=B.blankProject();await B.openProject(new File([JSON.stringify(empty)],'SYNTHETIC-empty.wbproj',{type:'application/json'}));assert(B.state.p.sources.length===0,'Destination did not open empty');key('v');
    let image=B.getGroup().objects.find(v=>v.type==='image');assert(image,'Keyboard paste did not create a figure image');assert(B.state.p.sources.find(v=>v.id===image.sourceId)?.pixels===pixels,'Pasted original pixels lost or substituted');assert(image.rois.length===0&&!image.referenceId&&!image.controlId&&!image.totalId,'Figure paste copied analytical sample assignments');
    key('z');assert(B.getGroup().objects.length===0&&B.state.p.sources.length===0,'Keyboard undo did not restore the empty destination');key('z',true);image=B.getGroup().objects.find(v=>v.type==='image');assert(image&&B.state.p.sources.find(v=>v.id===image.sourceId)?.pixels===pixels,'Keyboard redo lost the pasted original');B.validate(B.state.p);reset();
  });
  await check('Optical refraction stays isolated from analytical pixels and export nodes',async()=>{reset();B.state.ui.tab='edit';B.render();await B.opticsReady;const original=JSON.stringify(B.state.p),surfaces=B.liquidOptics.count;assert(surfaces>=4,'Optical surfaces missing');assert(document.querySelector('feDisplacementMap'),'No refraction primitive');assert(!document.querySelector('#figure').closest('.lq-refraction'),'Scientific figure entered optical layer');assert(getComputedStyle(document.querySelector('#figure')).filter==='none','Scientific figure was filtered');const filterCount=document.querySelectorAll('svg defs filter').length;B.render();await B.opticsReady;assert(JSON.stringify(B.state.p)===original,'Optics changed project data');assert(document.querySelectorAll('svg defs filter').length===filterCount,'Optical filters leaked after repaint');});
  await check('All eight resize handles and live drag previews use their displayed geometry',()=>{
    reset();
    const pointer=(node,type,x,y)=>{
      const event=new PointerEvent(type,{bubbles:true,cancelable:true,button:0,buttons:type==='pointerup'?0:1,clientX:x,clientY:y});
      node.dispatchEvent(event);
    };
    const screenPoint=(svg,x,y)=>new DOMPoint(x,y).matrixTransform(svg.getScreenCTM());
    B.state.ui.tab='edit';
    const shape=B.getGroup().objects.find(o=>o.type==='image');
    B.state.ui.selected=[shape.id];
    B.render();
    const handles=Array.from(document.querySelectorAll('#figure [data-resize]'),node=>node.dataset.handle).sort();
    assert(handles.join(',')==='e,n,ne,nw,s,se,sw,w','Missing active resize handles: '+handles);
    const old={x:shape.x,y:shape.y,w:shape.w,h:shape.h};
    const handle=one('#figure [data-handle="nw"]');
    const start=screenPoint(one('#figure'),old.x,old.y);
    const end=screenPoint(one('#figure'),old.x-15,old.y-15*old.h/old.w);
    pointer(handle,'pointerdown',start.x,start.y);
    pointer(document,'pointermove',end.x,end.y);
    pointer(document,'pointerup',end.x,end.y);
    const edited=B.getGroup().objects.find(o=>o.id===shape.id);
    assert(edited.w>old.w+10&&Math.abs(edited.x+edited.w-old.x-old.w)<1,'Northwest handle moved the opposite edge');
    B.performUndo(false);
    assert(Math.abs(B.getGroup().objects.find(o=>o.id===shape.id).w-old.w)<.001,'Undo failed');

    B.state.ui.tab='analysis';
    B.state.ui.analysisId=shape.id;
    B.state.ui.analysisTool='background';
    B.render();
    const svg=one('#analysis-image');
    const a=screenPoint(svg,10,10),b=screenPoint(svg,50,25);
    pointer(svg,'pointerdown',a.x,a.y);
    pointer(document,'pointermove',b.x,b.y);
    const preview=one('#analysis-image .live-rect').getBBox();
    assert(Math.abs(preview.width-40)<2&&Math.abs(preview.height-15)<2,'Live ROI preview did not match the drag');
    pointer(document,'pointerup',b.x,b.y);
    const bg=B.getAnalysis().background;
    assert(Math.abs(bg.w-40)<3&&Math.abs(bg.h-15)<3,'Committed rectangle differs from preview');
    B.commit('SYNTHETIC rotate analysis',(_project,group)=>{
      const obj=group.objects.find(o=>o.id===shape.id);
      obj.analysis={...B.analysisDefaults(),method:'ellipse',rotation:30};
    });
    B.state.ui.analysisTool='crop';
    B.render();
    const crop=one('#analysis-image');
    assert(crop.hasAttribute('data-display-crop')&&!crop.hasAttribute('data-analysis-rotation'),'Crop uses the corrected frame');
    assert(crop.querySelector('[data-roi]')===null,'Rotated ROIs overlaid on original image');
    assert(crop.querySelector('g[transform*="rotate(0 "]'),'Displayed source still rotated');
    B.state.ui.analysisTool='roi';
    B.render();
    assert(one('#analysis-image').getAttribute('data-analysis-rotation')==='30','Analysis rotation was lost');
    assert(document.querySelector('#analysis-image [data-roi] ellipse'),'ROI overlay was lost on return');
    B.commit('SYNTHETIC mixed legacy ROI shapes',(_project,group)=>{
      const obj=group.objects.find(o=>o.id===shape.id);
      obj.analysis.method='rect';
      obj.rois[0].shape='ellipse';
      obj.rois[1].shape='profile';
    });
    const mixed=B.getAnalysis();
    B.state.ui.roiId=mixed.rois[1].id;
    B.render();
    const rows=B.records(B.state.p,B.getGroup()).filter(r=>r.objectId===shape.id);
    assert(rows[0].method==='ellipse'&&rows[1].method==='profile','Measurement lost individual ROI methods');
    assert(one('#analysis-image [data-roi="'+mixed.rois[0].id+'"]').querySelector('ellipse'),'Individual ellipse drawn as a rectangle');
    assert(one('#analysis-image [data-roi="'+mixed.rois[1].id+'"]').querySelector('rect'),'Profile bounds drawn as an ellipse');
    assert(document.querySelector('.profile-panel'),'Individual profile has no plot or baseline controls');

    reset();
  });
  webkit.messageHandlers.qaResult.postMessage({suite:'real WebKit app components',passed:tests.filter(v=>v.pass).length,total:tests.length,tests,errors,exports:saved.map(v=>({name:v.name,bytes:v.bytes.length,mime:v.mime}))});
})().catch(error=>webkit.messageHandlers.qaResult.postMessage({fatal:String(error),stack:error.stack}));
