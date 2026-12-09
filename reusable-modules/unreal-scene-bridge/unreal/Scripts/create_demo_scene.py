"""Create an additive SceneBridgeDemo map in the isolated example project.

Requires this module, PythonScriptPlugin and EditorScriptingUtilities. Refuses to
overwrite an existing demo or discard unsaved maps. No arena assets are loaded.
"""
import unreal

ROOT = '/Game/SceneBridgeDemo'
LEVEL = ROOT + '/SceneBridgeDemo'
HOST = 'http://127.0.0.1:10009'


def require(value, message):
    if not value:
        raise RuntimeError(message)
    return value


def create_material(name, texture_parameter=None, color=(.12,.17,.25,1), led=False):
    tools = unreal.AssetToolsHelpers.get_asset_tools()
    edit = unreal.MaterialEditingLibrary
    mat = require(tools.create_asset(name, ROOT, unreal.Material, unreal.MaterialFactoryNew()), name)
    mat.set_editor_property('two_sided', led)
    if led:
        mat.set_editor_property('shading_model', unreal.MaterialShadingModel.MSM_UNLIT)
    if texture_parameter:
        node = edit.create_material_expression(mat, unreal.MaterialExpressionTextureSampleParameter2D)
        node.set_editor_property('parameter_name', texture_parameter)
        node.set_editor_property('texture', require(unreal.load_asset('/Engine/EngineResources/WhiteSquareTexture'), 'White texture'))
        output = 'RGB'
    else:
        node = edit.create_material_expression(mat, unreal.MaterialExpressionConstant3Vector)
        node.set_editor_property('constant', unreal.LinearColor(*color))
        output = ''
    if led:
        intensity = edit.create_material_expression(mat, unreal.MaterialExpressionScalarParameter)
        intensity.set_editor_property('parameter_name', 'IntensityScale')
        intensity.set_editor_property('default_value', 1.0)
        # Retained controller calibrates its full LED shader with scale 8 at
        # 3000 nits. The simple demo parent normalizes that for plain texture use.
        scale = edit.create_material_expression(mat, unreal.MaterialExpressionMultiply)
        scale.set_editor_property('const_b', .125)
        require(edit.connect_material_expressions(intensity,'',scale,'A'), 'Intensity link')
        product = edit.create_material_expression(mat, unreal.MaterialExpressionMultiply)
        require(edit.connect_material_expressions(node,output,product,'A'), 'Texture link')
        require(edit.connect_material_expressions(scale,'',product,'B'), 'Scale link')
        node, output = product, ''
    require(edit.connect_material_property(node,output,
        unreal.MaterialProperty.MP_EMISSIVE_COLOR if led else unreal.MaterialProperty.MP_BASE_COLOR), 'Material output')
    if not led:
        rough = edit.create_material_expression(mat, unreal.MaterialExpressionConstant)
        rough.set_editor_property('r',.65)
        require(edit.connect_material_property(rough,'',unreal.MaterialProperty.MP_ROUGHNESS), 'Roughness')
    edit.layout_material_expressions(mat)
    edit.recompile_material(mat)
    require(unreal.EditorAssetLibrary.save_loaded_asset(mat), 'Save material')
    return mat


def main():
    require(hasattr(unreal, 'SportsTwinCameraDirectorActor'), 'Compile and enable SportsTwinRuntime first')
    require(not unreal.EditorAssetLibrary.does_asset_exist(LEVEL), 'Demo map exists; open it rather than regenerating')
    require(not unreal.EditorLoadingAndSavingUtils.get_dirty_map_packages(), 'Save existing map changes before generating the example')
    require(unreal.get_editor_subsystem(unreal.LevelEditorSubsystem).new_level(LEVEL), 'Create demo map')
    actors = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    led_mat = create_material('M_SceneBridge_LED', 'CanvasTexture', led=True)
    floor_mat = create_material('M_SceneBridge_Surface', 'SurfaceTexture')
    accent_mat = create_material('M_SceneBridge_Accent', color=(.12,.3,.65,1))

    def mesh(label, source, position, scale, material, rotation=unreal.Rotator()):
        actor = require(actors.spawn_actor_from_class(unreal.StaticMeshActor, unreal.Vector(*position), rotation), label)
        actor.set_actor_label(label)
        component = actor.static_mesh_component
        component.set_static_mesh(require(unreal.load_asset(source), source))
        component.set_material(0, material)
        actor.set_actor_scale3d(unreal.Vector(*scale))
        return actor

    floor = mesh('Demo Floor', '/Engine/BasicShapes/Cube', (0,0,-20), (20,20,.2), floor_mat)
    plane = mesh('SceneBridge Demo LED', '/Engine/BasicShapes/Plane', (400,0,230), (4,4,4), led_mat,
        unreal.Rotator(pitch=-90,yaw=0,roll=0))
    mesh('Blue Cube', '/Engine/BasicShapes/Cube', (100,-200,60), (1.2,1.2,1.2), accent_mat)
    mesh('Blue Sphere', '/Engine/BasicShapes/Sphere', (-150,160,80), (1.6,1.6,1.6), accent_mat)

    sun = actors.spawn_actor_from_class(unreal.DirectionalLight, unreal.Vector(0,0,500),
        unreal.Rotator(pitch=-45,yaw=-30,roll=0))
    sun.set_actor_label('Demo Key Light')
    sun.light_component.set_intensity(3.0)
    binding = actors.spawn_actor_from_class(unreal.SportsTwinSceneBindings, unreal.Vector())
    binding.set_actor_label('Scene Bridge Light and Surface Bindings')
    binding.set_editor_property('controlled_lights',[sun])
    binding.set_editor_property('texture_surface',floor.static_mesh_component)

    display = actors.spawn_actor_from_class(unreal.SportsTwinScoreboardDisplay, unreal.Vector())
    display.set_actor_label('Scene Bridge LED Receiver')
    display.set_editor_property('display_id','scoreboard-ad')
    display.set_editor_property('target_mesh',plane.static_mesh_component)
    display.set_editor_property('target_mesh_label','SceneBridge Demo LED')
    display.set_editor_property('base_led_material',led_mat)
    display.set_editor_property('canvas_width',1024)
    display.set_editor_property('canvas_height',1024)
    display.set_editor_property('logical_resolution',unreal.IntPoint(1024,1024))
    display.set_editor_property('draw_scoreboard_fallback',False)
    display.set_editor_property('led_luminance_calibration',1.0)

    # Five tagged inputs + the active player camera are required by the original
    # six-input 2x3 compositor. Keeping their tags preserves the existing APIs.
    cameras = (
        ('cam-ue-wide',(-800,-550,450),(0,0,180)),
        ('cam-ue-close',(-350,-100,240),(350,0,200)),
        ('cam-ue-baseline',(-400,650,280),(200,0,180)),
        ('cam-ue-top',(0,0,1200),(0,0,0)),
        ('cam-ue-sideline',(100,-750,350),(100,0,180)),
    )
    for tag, position, target in cameras:
        loc = unreal.Vector(*position)
        rot = unreal.MathLibrary.find_look_at_rotation(loc,unreal.Vector(*target))
        camera = actors.spawn_actor_from_class(unreal.CameraActor,loc,rot)
        camera.set_actor_label('Scene Bridge '+tag)
        camera.set_editor_property('tags',[unreal.Name(tag)])
        camera.camera_component.set_field_of_view(65.0)
    start = actors.spawn_actor_from_class(unreal.PlayerStart,unreal.Vector(-550,-400,130),
        unreal.Rotator(pitch=0,yaw=30,roll=0))
    start.set_actor_label('Scene Bridge Player Start')
    director = actors.spawn_actor_from_class(unreal.SportsTwinCameraDirectorActor,unreal.Vector())
    director.set_actor_label('Scene Bridge Director')
    director.set_editor_property('server_url',HOST)
    director.set_editor_property('create_missing_cameras',False)
    director.set_editor_property('program_led_target_display_id','scoreboard-ad')
    director.set_editor_property('program_led_width',1024)
    director.set_editor_property('program_led_height',1024)
    require(unreal.EditorLoadingAndSavingUtils.save_current_level(), 'Save demo level')
    unreal.log('SCENE_BRIDGE_DEMO_CREATED '+LEVEL)


main()
