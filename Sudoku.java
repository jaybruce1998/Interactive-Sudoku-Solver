import java.io.*;
public class Sudoku
{
	private boolean[][][] candidates;
	private int[][] remaining;
	private String tabs;
	//private static int maxDepth=0;
	public Sudoku(String puzzle, String output)
	{
		candidates=new boolean[9][9][9];
		remaining=new int[9][9];
		tabs="";
		for(int r=0; r<9; r++)
			for(int c=0; c<9; c++)
			{
				remaining[r][c]=9;
				for(int v=0; v<9; v++)
					candidates[r][c][v]=true;
			}
        try(BufferedReader reader=new BufferedReader(new FileReader(puzzle)))
		{
			System.setOut(new PrintStream(new File(output)));
			for(int r=0; r<9; r++)
			{
				char[] l=reader.readLine().toCharArray();
				if(l.length!=9)
					throw new RuntimeException("Row "+(r+1)+" is malformed");
				for(int c=0; c<9; c++)
				{
					int v=l[c]-'1';
					if(v<0||v>8)
						continue;
					if(!candidates[r][c][v])
						throw new RuntimeException(v+1+" cannot go at r"+(r+1)+"c"+(c+1));
					System.out.println("r"+(r+1)+"c"+(c+1)+"="+(v+1)+"!");
					setNow(r, c, v);
				}
			}
        }
		catch(IOException e)
		{
            System.err.println("Error reading file: "+e.getMessage());
        }
	}
	public Sudoku(Sudoku s, int i, int j, int n)
	{
		candidates=new boolean[9][9][9];
		remaining=new int[9][9];
		tabs=s.tabs+"\t";
		/*if(tabs.length()>maxDepth)
		{
			maxDepth=tabs.length();
			System.out.println("This is the first time being at depth "+maxDepth);
		}*/
		for(int r=0; r<9; r++)
			for(int c=0; c<9; c++)
			{
				remaining[r][c]=s.remaining[r][c];
				for(int v=0; v<9; v++)
					candidates[r][c][v]=s.candidates[r][c][v];
			}
		setNow(i, j, n);
	}
	private void setNow(int r, int c, int v)
	{
		for(int i=0; i<v; i++)
			candidates[r][c][i]=false;
		for(int i=v+1; i<9; i++)
			candidates[r][c][i]=false;
		if(!set(r, c, v))
			throw new RuntimeException("The puzzle has unfillable cells");
	}
	private boolean remove(int r, int c, int v)
	{
		if(candidates[r][c][v])
		{
			if(remaining[r][c]==1)
			{
				System.out.println(tabs+"r"+(r+1)+"c"+(c+1)+" died.");
				return false;
			}
			candidates[r][c][v]=false;
			remaining[r][c]--;
		}
		return true;
	}
	private boolean set(int r, int c, int v)
	{
		for(int i=0; i<9; i++)
			if(i!=r&&!remove(i, c, v))
				return false;
		for(int j=0; j<9; j++)
			if(j!=c&&!remove(r, j, v))
				return false;
		for(int i=r/3*3, mr=i+3, fc=c/3*3, mc=fc+3; i<mr; i++)
			for(int j=fc; j<mc; j++)
				if((i!=r||j!=c)&&!remove(i, j, v))
					return false;
		remaining[r][c]=0;
		return true;
	}
	public Sudoku solve()
	{
		boolean b=true;
		while(b)
		{
			b=false;
			for(int r=0; r<9; r++)
				for(int c=0; c<9; c++)
					if(remaining[r][c]==1)
					{
						for(int v=0; v<9; v++)
							if(candidates[r][c][v])
							{
								System.out.println(tabs+"r"+(r+1)+"c"+(c+1)+"="+(v+1));
								if(set(r, c, v))
									break;
								else
									return null;
							}
						b=true;
					}
			if(!b)
				for(int r=0; r<9; r++)
					for(int c=0; c<9; c++)
						if(remaining[r][c]>1)
							for(int v=0; v<9; v++)
								if(candidates[r][c][v])
									if(remaining[r][c]==1)
									{
										System.out.println(tabs+"r"+(r+1)+"c"+(c+1)+"="+(v+1));
										if(set(r, c, v))
										{
											r=8;
											c=8;
											b=true;
											break;
										}
										else
											return null;
									}
									else
									{
										System.out.println(tabs+"r"+(r+1)+"c"+(c+1)+"="+(v+1)+"?");
										Sudoku s=new Sudoku(this, r, c, v).solve();
										if(s==null)
										{
											System.out.println(tabs+"r"+(r+1)+"c"+(c+1)+"!="+(v+1));
											candidates[r][c][v]=false;
											remaining[r][c]--;
										}
										else
											return s;
									}
		}
		return this;
	}
	public String toString()
	{
		String s="";
		for(int r=0; r<9; r++)
		{
			s+="\n";
			for(int c=0; c<9; c++)
				if(remaining[r][c]==0)
				{
					for(int v=0; v<9; v++)
						if(candidates[r][c][v])
						{
							s+=v+1;
							break;
						}
				}
				else
					s+=0;
		}
		return s;
	}
	public static void main(String[] a)
	{
		String puzzle="puzzle.txt", output="output.txt";
		switch(a.length)
		{
		case 0:
			System.out.println("No arguments provided, using puzzle.txt and output.txt");
			break;
		case 1:
			puzzle=a[0];
			System.out.println("No output file specified, using output.txt");
			break;
		default:
			puzzle=a[0];
			output=a[1];
			if(a.length>2)
				System.out.println("Hey man, you gave me a lot of arguments.\nIf your filenames have spaces wrap them in quotes!");
		}
		System.out.println(new Sudoku(puzzle, output).solve());
		System.out.print("Done");
	}
}