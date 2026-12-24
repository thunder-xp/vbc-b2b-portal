import styles from "./OperationalDashboard.module.css";

/** Decorative orthographic detail, deliberately independent of product media. */
export function CameraDrawing() {
  return (
    <svg aria-hidden="true" focusable="false" className={styles.camera} viewBox="0 0 408 208" fill="none"
      stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" strokeLinecap="round">
      <g opacity=".36" strokeWidth=".7">
        <path d="M20 175 385 24M9 115 351 6M14 198 406 151M33 87l339 43M111 12v187M250 6v182M362 12v174M6 140h390M46 164h332" />
        <path d="M35 126 391 62M74 66v115m108-162v164m162-169v163" strokeDasharray="5 6" />
        <path d="M60 187h190m-184-4-6 4 6 4m178 0 6-4-6-4M65 76 242 25M61 71l8 10m168-61 8 10" />
      </g>
      <g transform="rotate(-8 205 106)">
        <g transform="rotate(8 333 101)">
          <ellipse cx="355" cy="93" rx="34" ry="53" />
          <ellipse cx="357" cy="93" rx="29" ry="49" />
          <path d="M352 40h-10c-42 2-43 103 0 106h11m7-92v24m0 29v23m-23-37h43" opacity=".65" />
          <ellipse cx="360" cy="52" rx="2.4" ry="4" /><ellipse cx="360" cy="134" rx="2.4" ry="4" />
          <ellipse cx="379" cy="93" rx="2.4" ry="4" />
          <path d="M343 70c22 0 22 46 0 46l-35-5v-36z" fill="var(--retail-primary-hover)" />
          <ellipse cx="310" cy="93" rx="10" ry="18" />
          <path d="M314 82h-41v22h41c7 0 7-22 0-22Z" fill="var(--retail-primary-hover)" />
          <path d="M279 87h39m-39 6h39m-39 5h39M330 73q16 20 0 40m6-41q17 21 0 42" opacity=".5" />
        </g>
        <path d="M221 75h45c26 1 32 52 4 54l-46 5Z" fill="var(--retail-primary-hover)" />
        <path d="M244 77q26 25 4 54m4-54q27 23 5 53m3-53q28 25 6 52m-1-52q28 24 6 51M254 95h16m-14 11h20" opacity=".65" />
        <path d="M82 61 213 47q36-3 39 47 4 49-30 52l-122 5Z" fill="var(--retail-primary-hover)" />
        <g opacity=".42" strokeWidth=".8">
          {Array.from({ length: 10 }, (_, i) => <path key={i} d={`M${106 + i * 12} ${60 - i}q37 44 14 ${90 + i / 2}`} />)}
          <path d="M119 80 248 69M125 94l126-10m-125 24 126-8m-127 21 125-6m-130 19 123-5m-129 14 120-4" />
        </g>
        <path d="M64 83q-1-23 23-26l126-14c25-3 41 13 44 48l-11 5-109 10Z" fill="var(--retail-primary)" />
        <path d="M79 69 225 53m-125 21 138-15m-123 22 132-13M128 92l124-12M108 55q25 4 34 49m-11-51q26 6 33 49m-11-51q26 5 33 49m-10-52q26 5 33 50m-10-52q26 5 33 49" opacity=".45" />
        <rect x="61" y="61" width="76" height="93" rx="24" fill="var(--color-blue-950)" />
        <rect x="66" y="66" width="66" height="83" rx="21" />
        <ellipse cx="99" cy="108" rx="25" ry="32" />
        <ellipse cx="99" cy="108" rx="20" ry="26" strokeDasharray="2 3" />
        <ellipse cx="99" cy="108" rx="15" ry="20" />
        <ellipse cx="99" cy="108" rx="10" ry="14" />
        <path d="M92 106q1-8 7-9m-19 42h6m25 0h6M80 76h6m25 0h6" />
      </g>
    </svg>
  );
}
