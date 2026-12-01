export class Point {
  constructor(public mX = 0, public mY = 0) {}
}
export class Rect {
  constructor(public mX = 0, public mY = 0, public mWidth = 0, public mHeight = 0) {}
  clone(): Rect { return new Rect(this.mX, this.mY, this.mWidth, this.mHeight); }
  Contains(x: number, y: number): boolean;
  Contains(p: Point): boolean;
  Contains(x: number | Point, y?: number): boolean {
    const a = typeof x === 'number' ? x : x.mX;
    const b = typeof x === 'number' ? y! : x.mY;
    return a >= this.mX && a < this.mX + this.mWidth && b >= this.mY && b < this.mY + this.mHeight;
  }
  Intersects(r: Rect): boolean {
    return this.mX < r.mX + r.mWidth && this.mX + this.mWidth > r.mX &&
      this.mY < r.mY + r.mHeight && this.mY + this.mHeight > r.mY;
  }
  Intersection(r: Rect): Rect {
    const x = Math.max(this.mX,r.mX), y = Math.max(this.mY,r.mY);
    const w = Math.min(this.mX+this.mWidth,r.mX+r.mWidth)-x;
    const h = Math.min(this.mY+this.mHeight,r.mY+r.mHeight)-y;
    return w < 0 || h < 0 ? new Rect() : new Rect(x,y,w,h);
  }
  Union(r: Rect): Rect {
    const x = Math.min(this.mX,r.mX), y = Math.min(this.mY,r.mY);
    return new Rect(x,y,Math.max(this.mX+this.mWidth,r.mX+r.mWidth)-x,
      Math.max(this.mY+this.mHeight,r.mY+r.mHeight)-y);
  }
  Offset(x: number, y: number): void;
  Offset(p: Point): void;
  Offset(x: number|Point,y?: number): void {
    this.mX += typeof x === 'number' ? x : x.mX;
    this.mY += typeof x === 'number' ? y! : x.mY;
  }
  Inflate(x: number,y: number): Rect {
    this.mX-=x; this.mY-=y; this.mWidth+=2*x; this.mHeight+=2*y; return this.clone();
  }
}
export class Color {
  mRed: number; mGreen: number; mBlue: number; mAlpha: number;
  static get White(): Color { return new Color(255,255,255); }
  static get Black(): Color { return new Color(); }
  constructor();
  constructor(argb: number, alpha?: number);
  constructor(r: number,g: number,b: number,a?: number);
  constructor(r = 0,g?: number,b?: number,a = 255) {
    if (b === undefined) {
      this.mRed=(r>>>16)&255; this.mGreen=(r>>>8)&255; this.mBlue=r&255;
      this.mAlpha=g ?? ((r>>>24)||255);
    } else { this.mRed=r; this.mGreen=g!; this.mBlue=b; this.mAlpha=a; }
  }
  clone(): Color {return new Color(this.mRed,this.mGreen,this.mBlue,this.mAlpha);}
  GetRed(): number {return this.mRed;}
  GetGreen(): number {return this.mGreen;}
  GetBlue(): number {return this.mBlue;}
  GetAlpha(): number {return this.mAlpha;}
  ToInt(): number {return ((this.mAlpha<<24)|(this.mRed<<16)|(this.mGreen<<8)|this.mBlue)>>>0;}
  get rgb(): number {return this.ToInt()&0xffffff;}
  get alpha(): number {return Math.max(0,Math.min(1,this.mAlpha/255));}
}
