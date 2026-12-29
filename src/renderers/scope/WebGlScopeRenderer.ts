// Waveforms only. Labels, crosshairs and the fallback share the 2D canvas.
export class WebGlScopeRenderer {
  private program: WebGLProgram;
  private buffer: WebGLBuffer;
  private scale: WebGLUniformLocation | null;
  private color: WebGLUniformLocation | null;
  private w = 1;
  private h = 1;
  constructor(private gl: WebGL2RenderingContext) {
    const program = gl.createProgram()!;
    this.program = program;
    const shader = (type: number, source: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, '#version 300 es\n' + source);
      gl.compileShader(s);
      gl.attachShader(program, s);
      gl.deleteShader(s);
    };
    shader(
      gl.VERTEX_SHADER,
      `layout(location=0) in vec2 point;
      uniform vec4 transform;
      void main(){ gl_Position=vec4(point*transform.xy+transform.zw,0.,1.); }`,
    );
    shader(
      gl.FRAGMENT_SHADER,
      `precision mediump float;
      uniform vec3 ink;
      out vec4 fragment;
      void main(){fragment=vec4(ink,1.);}`,
    );
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      throw Error('WebGL2 shader link failed');
    }
    this.buffer = gl.createBuffer()!;
    this.scale = gl.getUniformLocation(program, 'transform');
    this.color = gl.getUniformLocation(program, 'ink');
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(0);
  }
  begin(w: number, h: number) {
    const gl = this.gl;
    this.w = w;
    this.h = h;
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }
  draw(data: Float32Array, runs: number[], color: string, sx: number, sy: number, x: number, y: number) {
    const gl = this.gl;
    gl.uniform4f(
      this.scale,
      (2 * sx) / this.w,
      (-2 * sy) / this.h,
      (2 * x) / this.w - 1,
      1 - (2 * y) / this.h,
    );
    const rgb = color.match(/\d+/g)?.map((v) => Number(v) / 255) ?? [];
    gl.uniform3f(this.color, rgb[0] ?? 1, rgb[1] ?? 1, rgb[2] ?? 1);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
    let start = 0;
    for (const end of runs) {
      gl.drawArrays(gl.LINE_STRIP, start, end - start);
      start = end;
    }
  }
  dispose() {
    this.gl.deleteBuffer(this.buffer);
    this.gl.deleteProgram(this.program);
  }
}
