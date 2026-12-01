/* Earth illumination in a plate carrée projection. Longitudes are east-positive. */
const daylight = (() => {
  const radians = Math.PI / 180;
  const phases = [
    { name: "Daylight", minimum: -0.8333, color: [231, 199, 139] },
    { name: "Civil twilight", minimum: -6, color: [183, 128, 98] },
    { name: "Nautical twilight", minimum: -12, color: [123, 107, 133] },
    { name: "Astronomical twilight", minimum: -18, color: [75, 90, 120] },
    { name: "Night", minimum: -90, color: [22, 35, 51] },
  ];
  // Illustrative preview colors sampled at solar center altitudes in degrees.
  const skyStops = [
    { altitude: -18, color: [0, 0, 0] },
    { altitude: -15, color: [8, 19, 33] },
    { altitude: -9, color: [20, 37, 63] },
    { altitude: -3, color: [36, 62, 100] },
    { altitude: 8, color: [56, 103, 142] },
  ];
  const map = document.getElementById("daylight-map");
  const width = map.width;
  const height = map.height;
  const context = map.getContext("2d", { alpha: false });
  const pixels = context?.createImageData(width, height);
  const timeLabel = document.getElementById("daylight-time");
  const observerLabel = document.getElementById("daylight-observer");
  const altitudeLabel = document.getElementById("daylight-altitude");
  const phaseLabel = document.getElementById("daylight-phase");
  const subsolarLabel = document.getElementById("daylight-subsolar");
  const sineLimits = phases.map(({ minimum }) => Math.sin(minimum * radians));
  const sinLatitude = Float64Array.from({ length: height }, (_, y) =>
    Math.sin((90 - (y + 0.5) * 180 / height) * radians));
  const cosLatitude = Float64Array.from(sinLatitude, (sine) => Math.sqrt(1 - sine * sine));
  const hourAngleCosine = new Float64Array(width);
  const projectX = (longitude) => (longitude + 180) * width / 360;
  const projectY = (latitude) => (90 - latitude) * height / 180;
  const coastline = new Path2D();
  const graticule = new Path2D();
  let visible = false;
  let observation;
  let painted;
  let sun;

  for (const polygon of DAYLIGHT_LAND) {
    for (const ring of polygon) {
      const [lon, lat] = ring[0];
      coastline.moveTo(projectX(lon), projectY(lat));
      for (let i = 1; i < ring.length; i++) {
        coastline.lineTo(projectX(ring[i][0]), projectY(ring[i][1]));
      }
      coastline.closePath();
    }
  }
  for (let longitude = -150; longitude <= 150; longitude += 30) {
    graticule.moveTo(projectX(longitude), 0);
    graticule.lineTo(projectX(longitude), height);
  }
  for (let latitude = -60; latitude <= 60; latitude += 30) {
    graticule.moveTo(0, projectY(latitude));
    graticule.lineTo(width, projectY(latitude));
  }
  for (const { name, color } of phases) {
    const key = document.createElement("li");
    const swatch = document.createElement("span");
    swatch.style.backgroundColor = `rgb(${color.join(",")})`;
    key.append(swatch, name);
    document.getElementById("daylight-legend").append(key);
  }

  function solarPosition(date) {
    const vector = Astronomy.GeoVector(Astronomy.Body.Sun, date, true);
    const ofDate = Astronomy.RotateVector(Astronomy.Rotation_EQJ_EQD(date), vector);
    const { ra, dec } = Astronomy.EquatorFromVector(ofDate);
    const longitude = ((ra - Astronomy.SiderealTime(date)) * 15 + 540) % 360 - 180;
    return { latitude: dec, longitude, timestamp: date.getTime() };
  }

  function phaseIndex(sineAltitude) {
    for (let index = 0; index < phases.length - 1; index++) {
      if (sineAltitude >= sineLimits[index]) return index;
    }
    return phases.length - 1;
  }

  function previewSkyColor(altitude) {
    const first = skyStops[0];
    const last = skyStops[skyStops.length - 1];
    if (altitude <= first.altitude) return `rgb(${first.color.join(", ")})`;
    if (altitude >= last.altitude) return `rgb(${last.color.join(", ")})`;

    const upper = skyStops.findIndex((stop) => stop.altitude >= altitude);
    const below = skyStops[upper - 1];
    const above = skyStops[upper];
    const fraction = (altitude - below.altitude) / (above.altitude - below.altitude);
    const color = below.color.map((channel, index) =>
      (channel + fraction * (above.color[index] - channel)).toFixed(2));
    return `rgb(${color.join(", ")})`;
  }

  function coordinates(latitude, longitude) {
    const lat = `${Math.abs(latitude).toFixed(2)}° ${latitude < 0 ? "S" : "N"}`;
    const lon = `${Math.abs(longitude).toFixed(2)}° ${longitude < 0 ? "W" : "E"}`;
    return `${lat}, ${lon}`;
  }

  function marker(latitude, longitude, cross) {
    const y = projectY(latitude);
    const x = projectX(longitude);
    // Wrap symbols across both edges of the antimeridian.
    for (const center of [x - width, x, x + width]) {
      context.beginPath();
      if (cross) {
        context.moveTo(center - 8, y);
        context.lineTo(center + 8, y);
        context.moveTo(center, y - 8);
        context.lineTo(center, y + 8);
        context.strokeStyle = "#141b1e";
        context.lineWidth = 6;
        context.stroke();
        context.strokeStyle = "#fff7dc";
      } else {
        context.arc(center, y, 7, 0, 2 * Math.PI);
        context.fillStyle = "#fff1ae";
        context.fill();
        context.strokeStyle = "#141b1e";
      }
      context.lineWidth = 2;
      context.stroke();
    }
  }

  function paint() {
    if (!visible || !context || painted === observation) return;
    painted = observation;
    if (!observation) {
      context.fillStyle = "#162333";
      context.fillRect(0, 0, width, height);
      return;
    }
    const { latitude, longitude } = observation;
    const sinDeclination = Math.sin(sun.latitude * radians);
    const cosDeclination = Math.cos(sun.latitude * radians);
    for (let x = 0; x < width; x++) {
      const longitudeAtPixel = (x + 0.5) * 360 / width - 180;
      hourAngleCosine[x] = Math.cos((longitudeAtPixel - sun.longitude) * radians);
    }
    // sin(altitude) = sin(latitude) sin(declination) + cos(latitude) cos(declination) cos(hour angle).
    const data = pixels.data;
    let offset = 0;
    for (let y = 0; y < height; y++) {
      const intercept = sinLatitude[y] * sinDeclination;
      const amplitude = cosLatitude[y] * cosDeclination;
      for (let x = 0; x < width; x++) {
        const color = phases[phaseIndex(intercept + amplitude * hourAngleCosine[x])].color;
        data[offset++] = color[0];
        data[offset++] = color[1];
        data[offset++] = color[2];
        data[offset++] = 255;
      }
    }
    context.putImageData(pixels, 0, 0);
    context.fillStyle = "#fff5d826";
    context.fill(coastline, "evenodd");
    context.strokeStyle = "#19211a80";
    context.lineWidth = 1;
    context.stroke(coastline);
    context.strokeStyle = "#fff9e22e";
    context.stroke(graticule);
    marker(sun.latitude, sun.longitude, false);
    marker(latitude, longitude, true);
  }

  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    paint();
  }).observe(map);

  function update(date, latitude, longitude) {
    const timestamp = date.getTime();
    if (!Number.isFinite(timestamp) || !Number.isFinite(latitude) || !Number.isFinite(longitude)
        || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
      observation = undefined;
      timeLabel.removeAttribute("datetime");
      timeLabel.textContent = "Enter a valid time and observer location";
      for (const label of [observerLabel, altitudeLabel, phaseLabel, subsolarLabel]) label.textContent = "—";
      paint();
      return;
    }
    if (observation?.timestamp === timestamp && observation.latitude === latitude && observation.longitude === longitude) {
      return observation.sky;
    }
    if (sun?.timestamp !== timestamp) sun = solarPosition(date);
    const local = new Astronomy.Observer(latitude, longitude, 0);
    const equatorial = Astronomy.Equator(Astronomy.Body.Sun, date, local, true, true);
    const altitude = Astronomy.Horizon(date, local, equatorial.ra, equatorial.dec).altitude;
    const phase = phases[phaseIndex(Math.sin(altitude * radians))];
    const sky = previewSkyColor(altitude);
    observation = { timestamp, latitude, longitude, sky };
    timeLabel.dateTime = date.toISOString();
    timeLabel.textContent = `${timeLabel.dateTime.slice(0, 19).replace("T", " ")} UTC`;
    observerLabel.textContent = coordinates(latitude, longitude);
    altitudeLabel.textContent = `${altitude.toFixed(2)}°`;
    phaseLabel.textContent = phase.name;
    subsolarLabel.textContent = coordinates(sun.latitude, sun.longitude);
    paint();
    return sky;
  }

  return { update };
})();
