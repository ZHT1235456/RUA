use super::*;
use std::io::{BufRead, BufReader, Write};
use std::process::{Command, Stdio};

fn response(name: &str, args: Value) -> Value {
    json!({"choices":[{"finish_reason":"tool_calls","message":{"tool_calls":[
        {"type":"function","function":{"name":name,"arguments":args.to_string()}}
    ]}}]})
}

#[test]
fn motion_steps_keep_limits_camera_and_axis_across_tool_decoding() {
    let decode = |steps: Value| parse(&response("run_plan", json!({"steps":steps,"more":false})));
    let call = decode(json!([
        {"op":"flyTo","point":[0,22,0],"speed_mps":2.5,"hold_s":2},
        {"op":"orbit","center":[0,22,12],"radius":8,"turns":2,"id":17},
        {"op":"perimeter","center":[0,22,12],"width":12,"depth":9,"clockwise":false},
        {"op":"survey","center":[0,22,12],"width":6,"depth":70,"spacing":1,"axis":"north-south"},
        {"op":"home","speed":1.5}
    ]))
    .unwrap();
    let data = serde_json::to_value(call).unwrap();
    let steps = &data["args"]["steps"];
    assert_eq!(steps[0]["speed"], 2.5);
    assert_eq!(steps[1]["clockwise"], true);
    assert_eq!(steps[1]["id"], 17);
    assert_eq!(steps[2]["clockwise"], false);
    assert_eq!(steps[3]["axis"], "north-south");
    assert_eq!(steps[4]["speed"], 1.5);
    for step in [
        json!({"op":"orbit","center":[0,22,12],"radius":0}),
        json!({"op":"orbit","center":[0,22,12],"radius":8,"turns":5}),
        json!({"op":"orbit","center":[0,22,12],"radius":8,"id":0}),
        json!({"op":"perimeter","center":[0,22,12],"width":0,"depth":9}),
        json!({"op":"survey","center":[0,22,12],"width":6,"depth":70,"spacing":1}),
        json!({"op":"survey","center":[0,22,12],"width":70,"depth":6,"spacing":1,"axis":"north-south"}),
        json!({"op":"survey","center":[0,22,12],"width":6,"depth":6,"spacing":1,"axis":"diagonal"}),
        json!({"op":"survey","center":[0,22,12],"width":6,"depth":6,"spacing":0.2}),
        json!({"op":"flyTo","point":[0,22,0],"speed":10}),
        json!({"op":"home","speed":0}),
        json!({"op":"home","speed":2,"unknown":true}),
    ] {
        assert!(decode(json!([step])).is_err(), "{step}");
    }
}

#[test]
fn direct_legs_accept_speed_limits_but_reject_out_of_range_requests() {
    for name in ["fly_to", "return_home"] {
        for speed in [0.1, 0.5, 2.0, 6.8, 7.0] {
            let mut args = json!({"speed_mps":speed,"hold_s":2,"more":false});
            if name == "fly_to" {
                args["point"] = json!([0, 6, 18]);
            }
            assert_eq!(
                parse(&response(name, args)).is_ok(),
                (0.5..=6.8).contains(&speed)
            );
        }
    }
}

fn scene() -> Scene {
    serde_json::from_value(json!({"seed":8,"density":1,"limits":{"lo":[-500,0,-500],"hi":[500,100,500]},
      "home":[0,4,0],"clearance_m":0.9,"state":{"position":[0,4,0],"velocity":[0,0,0],"margin_m":3,"yaw_rad":0,"elapsed_s":0},
      "counts":{"forklift":2},"nearby":[]})).unwrap()
}

#[test]
fn a_post_drop_inventory_requires_a_completed_drop_and_all_four_boxes() {
    let mut state = scene();
    state.state.elapsed_s = 32.;
    let mut turn = json!({
        "call":{"name":"run_plan","args":{"more":true,"steps":[
          {"op":"loadCargo","id":"C01"},{"op":"unloadCargo","destination":"A"}]}},
        "result":{"status":"completed","visited":2,"held_s":6.4,"elapsed_s":32,
          "position":[9.75,2.58,3],"safe":true,"cargo":[]}
    });
    for (id, pad, kind) in [
        ("C01", "A", "truck"),
        ("C02", "S2", "shelf"),
        ("C03", "S3", "shelf"),
        ("C04", "D", "truck"),
    ] {
        turn["result"]["cargo"].as_array_mut().unwrap().push(json!({
            "id":id,"name":id,"pad":pad,"kind":kind,"mass_kg":0.5,
            "position":[9.75,1.2,3],"distance_m":1.38
        }));
    }
    let accepts = |v: &Value| {
        let obs = serde_json::from_value::<Observation>(v.clone()).unwrap();
        request("卸货后复查库存", &state, &[obs]).is_ok()
    };
    assert!(accepts(&turn));
    let mut wrong = turn.clone();
    wrong["call"]["args"]["steps"][0]["id"] = json!("C02");
    assert!(!accepts(&wrong));
    wrong["call"]["args"]["steps"][1] = json!({"op":"home","seconds":1});
    assert!(!accepts(&wrong));
    turn["result"]["cargo"].as_array_mut().unwrap().pop();
    assert!(!accepts(&turn));
}

#[test]
fn transport_tools_follow_the_actual_rig_and_validate_inventory() {
    let mut s = scene();
    let rig = |attached: bool, carrying: Option<&str>, load: f64, tools: Value, pads: Value| {
        serde_json::from_value(json!({
            "attached":attached,"carrying":carrying,"load_kg":load,"capacity_kg":1,
            "available":tools,"free_pads":pads,"dock":[16,3.32,3.56]
        }))
        .unwrap()
    };
    let offered = |body: &Value, name: &str| {
        body["tools"]
            .as_array()
            .unwrap()
            .iter()
            .any(|t| t["function"]["name"] == name)
    };
    s.rig = Some(rig(
        false,
        None,
        0.,
        json!(["attach_arm"]),
        json!(["S4", "A", "B", "C"]),
    ));
    let plain = request("安装机械臂", &s, &[]).unwrap();
    assert!(
        offered(&plain, "attach_arm")
            && !offered(&plain, "find_cargo")
            && !offered(&plain, "load_cargo")
    );
    let attach = parse(&response("attach_arm", json!({"more":true}))).unwrap();
    assert!(attach.continues());
    let find = parse(&response("find_cargo", json!({}))).unwrap();
    assert!(find.continues());
    s.rig = Some(rig(
        true,
        None,
        0.42,
        json!(["find_cargo", "load_cargo", "detach_arm"]),
        json!(["S4", "A", "B", "C"]),
    ));
    let mut turns = json!([
        {"call":attach,"result":{"status":"completed","visited":1,"elapsed_s":7,"held_s":2.4,"position":[16,3.32,3.56],"safe":true}},
        {"call":find,"result":{"status":"read","visited":0,"elapsed_s":7,"held_s":0,"position":[16,3.32,3.56],"safe":true,
          "cargo":[{"id":"C01","name":"仪表箱","pad":"S1","kind":"shelf","mass_kg":0.32,"distance_m":3.058,"position":[18.725,1.938,3.68]}]}}
    ]);
    let history = |v: &Value| serde_json::from_value::<Vec<Observation>>(v.clone()).unwrap();
    let equipped = request("运送货物", &s, &history(&turns)).unwrap();
    assert!(
        offered(&equipped, "find_cargo")
            && offered(&equipped, "load_cargo")
            && offered(&equipped, "detach_arm")
    );
    assert!(!offered(&equipped, "attach_arm") && !offered(&equipped, "unload_cargo"));
    assert!(parse(&response(
        "run_plan",
        json!({"steps":[{"op":"loadCargo","id":"C01"},
      {"op":"unloadCargo","destination":"A"},{"op":"detachArm"},{"op":"home"}]})
    ))
    .is_ok());
    assert!(parse(&response("load_cargo", json!({"id":"truck","more":true}))).is_err());
    assert!(parse(&response(
        "unload_cargo",
        json!({"destination":"X","more":false})
    ))
    .is_err());
    let mut inbound = turns.clone();
    inbound[1]["result"]["cargo"][0] = json!({"id":"C04","name":"电气箱","kind":"truck","pad":"D","mass_kg":0.46,"position":[9.75,1.198,-1.05],"distance_m":8.05});
    assert!(request("把车里的货放回货架", &s, &history(&inbound)).is_ok());
    assert!(parse(&response(
        "run_plan",
        json!({"steps":[{"op":"loadCargo","id":"C04"},{"op":"unloadCargo","destination":"S4"}]})
    ))
    .is_ok());
    inbound[1]["result"]["cargo"][0]["kind"] = json!("shelf");
    assert!(request("查询货物", &s, &history(&inbound)).is_err());
    turns[1]["result"]["cargo"][0]["mass_kg"] = json!(5);
    assert!(request("查询货物", &s, &history(&turns)).is_err());
    s.rig = Some(rig(
        true,
        Some("C01"),
        0.74,
        json!(["find_cargo", "unload_cargo"]),
        json!(["S4", "A", "B", "C", "S1"]),
    ));
    let loaded = request("卸货", &s, &[]).unwrap();
    assert!(
        offered(&loaded, "unload_cargo")
            && !offered(&loaded, "detach_arm")
            && !offered(&loaded, "load_cargo")
    );
}

#[test]
fn reject_unknown_tools_and_invalid_arguments() {
    for (name, args) in [
        ("shell", json!({"command":"bad"})),
        ("inspect_site", json!({"site":"B4"})),
        (
            "inspect_object",
            json!({"id":0,"side":"west","hold_s":3,"more":true}),
        ),
        (
            "inspect_object",
            json!({"id":1,"side":"X","hold_s":3,"more":true}),
        ),
        ("fly_to", json!({"point":[0,8],"hold_s":3,"more":true})),
        (
            "fly_to",
            json!({"point":[0,8,2],"hold_s":3,"more":true,"speed":5}),
        ),
        ("return_home", json!({"hold_s":0,"more":true})),
        ("run_program", json!({"code":"  ","more":true})),
        ("run_program", json!({"code":"z".repeat(12001),"more":true})),
        ("search_objects", json!({"kind":"unknown"})),
    ] {
        assert!(parse(&response(name, args)).is_err(), "accepted {name}");
    }
    let mut multiple = response("stop_task", json!({}));
    let calls = multiple["choices"][0]["message"]["tool_calls"]
        .as_array_mut()
        .unwrap();
    calls.push(calls[0].clone());
    assert!(parse(&multiple).is_err());
}

#[test]
fn scene_and_tool_feedback_are_typed_and_bounded() {
    let mut s = scene();
    let mut observations:Vec<Observation>=serde_json::from_value(json!([{
      "call":{"name":"search_objects","args":{"kind":"forklift"}},
      "result":{"status":"read","visited":0,"held_s":0,"elapsed_s":0,"safe":true,"position":[0,4,0],"objects":[]}
    }])).unwrap();
    let body = request("巡检叉车", &s, &observations).unwrap();
    assert_eq!(body["tools"].as_array().unwrap().len(), 13);
    assert_eq!(body["messages"][3]["role"], "tool");
    assert!(body["messages"][4]["content"]
        .as_str()
        .unwrap()
        .contains("forklift"));
    assert!(!body.to_string().contains("Authorization"));
    assert!(!body.to_string().contains("B4"));
    observations[0].result.safe = false;
    assert!(request("巡检叉车", &s, &observations).is_err());
    assert!(request(" ", &s, &[]).is_err());
    assert!(request("sk-test-only-do-not-send", &s, &[]).is_err());
    s.counts.insert("unsupported".to_string(), 2);
    assert!(request("巡检", &s, &[]).is_err());
}

#[test]
fn count_flight_offers_drawing_after_distinct_completed_inspections_only() {
    let mut s = scene();
    s.count_flight = Some("forklift".into());
    let offered = |body: &Value, name: &str| {
        body["tools"]
            .as_array()
            .unwrap()
            .iter()
            .any(|t| t["function"]["name"] == name)
    };
    let instruction =
        "巡检所有叉车。之后按照叉车的数量来规划飞行轨迹。比如有“3”辆叉车，就按照“3”来飞行";
    let first = request(instruction, &s, &[]).unwrap();
    assert!(offered(&first, "run_plan") && !offered(&first, "fly_count"));
    assert!(first["messages"][2]["content"]
        .as_str()
        .unwrap()
        .contains("more 必须为 true"));
    let mut turn = json!({"call":{"name":"run_plan","args":{"steps":[{"op":"inspectNearest","kind":"forklift","count":2}],"more":true}},
        "result":{"status":"completed","visited":2,"held_s":4,"elapsed_s":22,"safe":true,"position":[1,4,2],"inspected_ids":[1,2]}});
    let body = |item: &Value| {
        request(
            instruction,
            &s,
            &serde_json::from_value::<Vec<Observation>>(json!([item])).unwrap(),
        )
    };
    let next = body(&turn).unwrap();
    assert!(offered(&next, "fly_count") && !offered(&next, "finish_observation"));
    assert!(!offered(&next, "run_plan"));
    assert!(parse(&response("fly_count", json!({"kind":"forklift"}))).is_ok());
    for args in [
        json!({"kind":"forklift","count":3}),
        json!({"kind":"all"}),
        json!({}),
    ] {
        assert!(parse(&response("fly_count", args)).is_err());
    }
    turn["result"]["inspected_ids"] = json!([1]);
    assert!(!offered(&body(&turn).unwrap(), "fly_count"));
    for invalid in [json!([]), json!([1, 1]), json!([1, 3])] {
        turn["result"]["inspected_ids"] = invalid;
        assert!(body(&turn).is_err());
    }
}

#[test]
fn flight_library_accepts_continuous_paths_and_bounds_its_parameters() {
    let path = json!(parse(&response("fly_path", json!({"points":[[2,4,3],[0,4,33]]}))).unwrap());
    assert_eq!(path["args"]["hold_s"], 0.25);
    assert_eq!(path["args"]["speed_mps"], 6.8);
    let compound = json!(parse(&response(
        "run_plan",
        json!({"steps":[{"op":"flyPath","points":[[1,5,3]]},{"op":"home"}]})
    ))
    .unwrap());
    assert_eq!(compound["args"]["steps"][0]["speed"], 6.8);
    for (name, params) in [
        ("fly_path", json!({"points":[]})),
        ("fly_path", json!({"points":[[2,3,4]],"speed_mps":8})),
        ("fly_path", json!({"points":[[2,3]]})),
        (
            "check_route",
            json!({"point":[1,4,32],"via":vec![[0,4,0];32]}),
        ),
        ("check_segment", json!({"point":[1,4,32],"access":true})),
        (
            "run_plan",
            json!({"steps":[{"op":"flyPath","points":vec![[0,4,0];33]}]}),
        ),
    ] {
        assert!(parse(&response(name, params)).is_err());
    }
    let mut observations: Vec<Observation> = serde_json::from_value(json!([{
        "call":{"name":"check_segment","args":{"point":[0,4,33]}},
        "result":{"status":"read","reachable":false,"visited":0,"held_s":0,"elapsed_s":0,
            "safe":true,"position":[0,4,0],"length_m":33}
    },{
        "call":{"name":"check_route","args":{"point":[0,4,33]}},
        "result":{"status":"read","reachable":true,"visited":0,"held_s":0,"elapsed_s":0,
            "safe":true,"position":[0,4,0],"length_m":33.67,"knots":[[1,5,19],[0,4,33]],
            "routing":{"searches":1,"iterations":188,"nodes":139,"rewires":58,
                "pieces":3,"length_m":33.67,"flight_s":10.545}}
    }]))
    .unwrap();
    let body = request("巡检", &scene(), &observations).unwrap();
    let route: Value =
        serde_json::from_str(body["messages"][5]["content"].as_str().unwrap()).unwrap();
    assert_eq!(route["routing"]["rewires"], 58);
    observations[1].result.knots = Some(vec![[0., 4., 1.]; 17]);
    assert!(request("巡检", &scene(), &observations).is_err());
}
#[test]
fn typed_plan_expands_defaults_and_rejects_bad_steps() {
    let result = response(
        "run_plan",
        json!({"steps":[
        {"op":"inspectNearest","kind":"forklift","count":2,"seconds":3},
        {"op":"home"}]}),
    );
    let parsed = json!(parse(&result).unwrap());
    assert_eq!(parsed["args"]["steps"][0]["side"], "auto");
    assert_eq!(parsed["args"]["steps"][1]["seconds"], 1.);
    assert_eq!(parsed["args"]["more"], false);
    for bad in [
        json!({"op":"inspectNearest","kind":"forklift","count":0}),
        json!({"op":"inspect","id":1,"side":"invalid"}),
        json!({"op":"flyTo","point":[4,8]}),
        json!({"op":"home","extra":true}),
        json!({"op":"hover","seconds":-1}),
        json!({"op":"unknown"}),
    ] {
        assert!(parse(&response("run_plan", json!({"steps":[bad]}))).is_err());
    }
    assert!(parse(&response("run_plan", json!({"steps":[]}))).is_err());
}

#[test]
fn rejected_attempt_can_be_repaired_but_never_counts_as_a_visit() {
    let entry = json!({
        "call":{"name":"run_program","args":{"code":"foo();","more":false}},
        "result":{"status":"rejected","visited":0,"elapsed_s":0,"held_s":0,
        "safe":true,"position":[0,4,0],"issue":{"stage":"runtime","line":1,"message":"未定义函数"}}
    });
    let history = |v: Value| serde_json::from_value::<Vec<Observation>>(v).unwrap();
    let body = request("巡检", &scene(), &history(json!([entry]))).unwrap();
    assert_eq!(body["messages"][3]["role"], "tool");
    let result: Value =
        serde_json::from_str(body["messages"][3]["content"].as_str().unwrap()).unwrap();
    assert_eq!(result["issue"]["line"], 1);
    assert_eq!(result["status"], "rejected");
    assert!(request("巡检", &scene(), &history(json!([entry, entry]))).is_ok());
    assert!(request("巡检", &scene(), &history(json!([entry, entry, entry]))).is_err());
    for (field, value) in [
        ("visited", json!(1)),
        ("elapsed_s", json!(12)),
        ("safe", json!(false)),
        ("issue", json!({"stage":"unknown","message":"x"})),
        ("objects", json!([])),
    ] {
        let mut invalid = entry.clone();
        invalid["result"][field] = value;
        assert!(request("巡检", &scene(), &history(json!([invalid]))).is_err());
    }
}

fn simulation(live: bool) -> Reply<()> {
    let mut child = Command::new("node")
        .args(["--experimental-strip-types", "../tests/agent-live.mjs"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let s: Scene = serde_json::from_str(&lines.next().unwrap().unwrap()).unwrap();
    let instruction="请直接调用一次 run_program 编写 JavaScript 程序。自定义一个巡检函数，依次巡检离起点最近的两辆叉车，每辆停留2秒，然后返回起点。全部用这一次调用完成。";
    let body = request(instruction, &s, &[])?;
    let start = std::time::Instant::now();
    let raw = if live {
        deepseek::exchange(Some(body))?
    } else {
        response(
            "run_program",
            json!({"code":"const scan=tool('scan',o=>inspect(o.id,2)); find('forklift').slice(0,2).forEach(scan);home()","more":false}),
        )
    };
    let call = parse(&raw)?;
    let millis = start.elapsed().as_millis();
    if !matches!(call, Call::RunProgram { .. }) {
        return Err("Model did not submit a program");
    }
    writeln!(input, "{}", json!(call)).unwrap();
    drop(input);
    let report: Value = serde_json::from_str(&lines.next().unwrap().unwrap()).unwrap();
    assert!(child.wait().unwrap().success());
    println!("response_ms={millis}, simulation={report}");
    assert_eq!(report["complete"], true);
    assert_eq!(report["safe"], true);
    assert_eq!(report["visited"], 3);
    for i in 0..2 {
        assert!(report["actions"][i][0]
            .as_str()
            .unwrap()
            .starts_with("叉车"));
        assert_eq!(report["actions"][i][1], 2);
    }
    assert_eq!(report["actions"][2][0], "返回起点");
    Ok(())
}
#[test]
fn reports_actual_visit_in_the_next_model_turn() {
    let mut turns:Vec<Observation>=serde_json::from_value(json!([{
        "call":{"name":"fly_to","args":{"point":[1,6,2],"hold_s":2,"more":true}},
        "result":{"visited":1,"status":"completed","elapsed_s":5,"position":[1,6,2],"safe":true,"held_s":2,
            "recent":[{"position":[1,6,2],"held_s":2,"elapsed_s":5}]}
    }])).unwrap();
    let body = request("巡检", &scene(), &turns).unwrap();
    let feedback: Value =
        serde_json::from_str(body["messages"][3]["content"].as_str().unwrap()).unwrap();
    assert_eq!(feedback["recent"][0]["held_s"], 2.0);
    turns[0].result.recent.as_mut().unwrap()[0].elapsed_s = 7.;
    assert!(request("巡检", &scene(), &turns).is_err());
}

fn observed() -> Value {
    json!({
        "call":{"name":"observe","args":{"object_id":1}},
        "result":{"visited":0,"status":"read","elapsed_s":0,"position":[0,4,0],"safe":true,"held_s":0,
            "camera":{"position":[0,4,0],"elapsed_s":0,"aim_id":1,"yaw_deg":30,"pitch_deg":-12,
                "vertical_fov_deg":58,"range_m":80,"truncated":false,
                "visible":[{"id":1,"kind":"forklift","center":[9.6,1.21,12.5],"distance_m":14,
                            "coverage_pct":3.2,"screen":[0.5,0.6]}]}}
    })
}

#[test]
fn observation_is_bound_to_the_latest_position_and_query_budget() {
    let history = |v: Value| serde_json::from_value::<Vec<Observation>>(v).unwrap();
    let mut s = scene();
    let good = history(json!([observed()]));
    let request_for = |s: &Scene| request("判断观测", s, &good);
    let body = request_for(&s).unwrap();
    assert!(body["messages"][3]["content"]
        .as_str()
        .unwrap()
        .contains("coverage_pct"));
    assert!(body["tools"][0]["function"]["parameters"]["properties"]["finding"].is_object());
    s.state.position[1] = 10.;
    assert!(request_for(&s).is_err());
    s.state.position[1] = 4.;
    s.max_requests = Some(9);
    assert!(request_for(&s).is_err());
    s.max_requests = Some(8);
    assert!(request_for(&s).is_ok());
    s.first_view = Some(FirstView {
        id: 1,
        side: "west".into(),
        min_hold_s: 1.0,
    });
    let start = request("从西侧观察", &s, &[]).unwrap();
    let prompt = start["messages"][2]["content"].as_str().unwrap();
    assert!(prompt.contains("first_view") && prompt.contains("west"));
    s.first_view.as_mut().unwrap().side = "unknown".into();
    assert!(request_for(&s).is_err());
    s.first_view = None;
    for (k, v) in [
        ("elapsed_s", json!(6)),
        ("yaw_deg", json!(378)),
        ("aim_id", json!(2)),
        ("truncated", json!(true)),
        ("pitch_deg", json!(92)),
    ] {
        let mut bad = observed();
        bad["result"]["camera"][k] = v;
        assert!(request("读图", &s, &history(json!([bad]))).is_err());
    }
    let mut bad = observed();
    bad["result"]["camera"]["visible"][0]["coverage_pct"] = json!(200);
    assert!(request("读图", &s, &history(json!([bad]))).is_err());
    assert!(request("读图", &s, &history(Value::Array(vec![observed(); 8]))).is_err());
}

#[test]
fn only_the_latest_tool_message_can_include_one_inline_camera_frame() {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let mut s = scene();
    let turns: Vec<Observation> = serde_json::from_value(json!([observed(), observed()])).unwrap();
    let frame = format!(
        "data:image/jpeg;base64,{}",
        STANDARD.encode([255, 216, 255, 192, 0, 8, 8, 1, 176, 3, 0, 3, 255, 217])
    );
    s.frame = Some(frame.clone());
    assert!(request("读图", &s, &turns).is_err());
    s.images = true;
    let body = request("读图", &s, &turns).unwrap();
    assert!(body["messages"][3]["content"].is_string());
    assert_eq!(body["messages"][5]["content"][1]["image_url"]["url"], frame);
    assert_eq!(body.to_string().matches("data:image/jpeg").count(), 1);
    assert!(request("读图", &s, &[]).is_err());
    for bad in [
        "https://example.invalid/cam.jpg",
        "file:///photo.jpg",
        "data:image/jpeg;base64,AAAA",
    ] {
        s.frame = Some(bad.to_string());
        assert!(request("读图", &s, &turns).is_err());
    }
}

#[test]
fn observations_and_findings_are_separate_from_motion_arguments() {
    let reply = response(
        "return_home",
        json!({"finding":"机身编号可见","hold_s":1,"more":false}),
    );
    assert!(decision(&reply, false).is_err());
    let parsed = json!(decision(&reply, true).unwrap());
    assert_eq!(parsed["finding"], "机身编号可见");
    assert_eq!(parsed["name"], "return_home");
    assert!(parsed["args"].get("finding").is_none());
    for args in [
        json!({"object_id":2,"pitch_deg":-60}),
        json!({"object_id":0}),
        json!({"pitch_deg":91}),
    ] {
        assert!(parse(&response("observe", args)).is_err());
    }
    assert!(parse(&response("observe", json!({}))).is_ok());
    assert!(parse(&response("finish_observation", json!({"summary":""}))).is_err());
}
#[test]
fn local_program_simulation() -> Reply<()> {
    simulation(false)
}
#[test]
#[ignore = "One paid call with an explicit opt-in"]
fn live_program() -> Reply<()> {
    if std::env::var("RUA_LIVE_PROGRAM").as_deref() != Ok("1") {
        return Err("Live test disabled");
    }
    simulation(true)
}
