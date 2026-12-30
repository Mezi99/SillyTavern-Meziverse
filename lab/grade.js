// Block centres and approach grades, in metres. The piers stay at sea level.
export const rows = [
    [-90,0],[-68,.6],[-32,.6],[-18,1.75],[18,1.75],
    [32,3.15],[68,3.15],[82,4.35],[118,4.35],
    [132,5.1],[168,5.1],[182,4.4],[218,4.4],[710,4.4],
];
export const columns = [[-900,0]];
for(let i=-6;i<=6;i++){
    const elevation=.72*Math.sin(i*.98);
    columns.push([68*i-27,elevation],[68*i+27,elevation]);
}
columns.push([900,0]);

function sample(profile,point){
    for(let i=1;i<profile.length;i++){
        const [end,b]=profile[i];
        if(point>end)continue;
        const [start,a]=profile[i-1];
        return a+(b-a)*Math.max(0,(point-start)/(end-start));
    }
    return profile.at(-1)[1];
}

export function grade(x,z){
    if(z<=-90)return 0;
    return sample(rows,z)+sample(columns,x)*Math.min(1,(z+90)/22);
}
